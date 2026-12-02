package com.smartattend.teacher

import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

data class ActiveSession(
    val id: String,
    val className: String,
    val subjectName: String,
    val expiresAt: String
)

data class BroadcasterConfig(
    val serviceUuid: String,
    val payload: ByteArray,
    val expiresAt: String
)

class AttendanceApi private constructor() {
    private val baseUrl = BuildConfig.API_BASE_URL.trimEnd('/')
    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    private val client = OkHttpClient.Builder()
        .cookieJar(ProcessCookieJar)
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .build()

    suspend fun login(email: String, password: String) {
        val body = JSONObject()
            .put("email", email)
            .put("password", password)
        request("/api/auth/login", "POST", body)
    }

    suspend fun activeSessions(): List<ActiveSession> {
        val response = request("/api/attendance/teacher/sessions/active", "GET")
        val sessions = response.optJSONArray("sessions")
            ?: throw IOException("The server response did not contain a sessions array.")
        return sessions.toSessionList()
    }

    suspend fun broadcaster(sessionId: String): BroadcasterConfig {
        val response = request(
            "/api/attendance/sessions/${sessionId.encodePathSegment()}/broadcaster",
            "GET"
        )
        val uuid = response.optString("serviceUuid").takeIf(String::isNotBlank)
            ?: throw IOException("The server did not provide a BLE service UUID.")
        val encodedPayload = response.optString("blePayloadBase64")
            .takeIf(String::isNotBlank)
            ?: throw IOException("The server did not provide a BLE payload.")
        val payload = try {
            android.util.Base64.decode(encodedPayload, android.util.Base64.DEFAULT)
        } catch (_: IllegalArgumentException) {
            throw IOException("The server returned an invalid Base64 BLE payload.")
        }
        val expiresAt = response.optString("expiresAt").takeIf(String::isNotBlank)
            ?: throw IOException("The server did not provide a broadcaster expiry.")
        return BroadcasterConfig(uuid, payload, expiresAt)
    }

    suspend fun setBroadcasting(sessionId: String, broadcasting: Boolean) {
        request(
            "/api/attendance/sessions/${sessionId.encodePathSegment()}/broadcaster",
            "POST",
            JSONObject().put("status", if (broadcasting) "broadcasting" else "stopped")
        )
    }

    private suspend fun request(path: String, method: String, body: JSONObject? = null): JSONObject =
        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            val requestBody = body?.toString()?.toRequestBody(jsonMediaType)
            val builder = Request.Builder().url(baseUrl + path)
            when (method) {
                "GET" -> builder.get()
                "POST" -> builder.post(requestBody ?: ByteArray(0).toRequestBody(jsonMediaType))
                else -> throw IllegalArgumentException("Unsupported HTTP method: $method")
            }

            client.newCall(builder.build()).execute().use { response ->
                val responseText = response.body?.string().orEmpty()
                if (!response.isSuccessful) {
                    val message = responseError(responseText)
                    throw IOException("API request failed (${response.code}): $message")
                }
                if (responseText.isBlank()) JSONObject() else try {
                    JSONObject(responseText)
                } catch (_: Exception) {
                    throw IOException("The server returned an invalid JSON response.")
                }
            }
        }

    private fun responseError(responseText: String): String {
        if (responseText.isBlank()) return "No error details were returned."
        return try {
            val json = JSONObject(responseText)
            json.optString("message").takeIf(String::isNotBlank)
                ?: json.optString("error").takeIf(String::isNotBlank)
                ?: responseText.take(300)
        } catch (_: Exception) {
            responseText.take(300)
        }
    }

    private fun JSONArray.toSessionList(): List<ActiveSession> =
        (0 until length()).map { index ->
            val item = optJSONObject(index)
                ?: throw IOException("The server returned an invalid session.")
            ActiveSession(
                id = item.optString("id").takeIf(String::isNotBlank)
                    ?: throw IOException("An active session did not include an ID."),
                className = item.optString("className").takeIf(String::isNotBlank)
                    ?: throw IOException("An active session did not include a class name."),
                subjectName = item.optString("subjectName").takeIf(String::isNotBlank)
                    ?: throw IOException("An active session did not include a subject name."),
                expiresAt = item.optString("expiresAt").takeIf(String::isNotBlank)
                    ?: throw IOException("An active session did not include an expiry.")
            )
        }

    private fun String.encodePathSegment(): String =
        java.net.URLEncoder.encode(this, Charsets.UTF_8.name()).replace("+", "%20")

    companion object {
        val shared: AttendanceApi by lazy(LazyThreadSafetyMode.SYNCHRONIZED) {
            AttendanceApi()
        }
    }
}

private object ProcessCookieJar : CookieJar {
    private val cookies = mutableListOf<Cookie>()

    @Synchronized
    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
        cookies.forEach { newCookie ->
            this.cookies.removeAll { it.name == newCookie.name && it.domain == newCookie.domain && it.path == newCookie.path }
            if (newCookie.expiresAt > System.currentTimeMillis()) this.cookies.add(newCookie)
        }
        this.cookies.removeAll { it.expiresAt <= System.currentTimeMillis() }
    }

    @Synchronized
    override fun loadForRequest(url: HttpUrl): List<Cookie> {
        cookies.removeAll { it.expiresAt <= System.currentTimeMillis() }
        return cookies.filter { it.matches(url) }
    }
}
