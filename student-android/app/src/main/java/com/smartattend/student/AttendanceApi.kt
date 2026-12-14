package com.smartattend.student

import android.location.Location
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException
import java.util.UUID
import java.util.concurrent.TimeUnit

class AttendanceApi(private val store: SecureStore) {
    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .build()
    private val jsonType = "application/json; charset=utf-8".toMediaType()

    @Synchronized
    fun authenticate(enrollmentNo: String, deviceId: String, allowRegistration: Boolean = true): String {
        DeviceKey.ensureKeyPair()
        store.put(KEY_ENROLLMENT, enrollmentNo)
        store.put(KEY_DEVICE_ID, deviceId)
        val challengeResponse = post(
            "/api/student-portal/mobile/login/challenge",
            JSONObject().put("enrollmentNo", enrollmentNo).put("deviceId", deviceId)
        )
        val challengeId = challengeResponse.optString("challengeId")
        val challenge = challengeResponse.optString("challenge")
        val mode = challengeResponse.optString("mode")
        if (challengeId.isBlank() || challenge.isBlank()) throw ApiException("The server returned an invalid sign-in challenge.")
        val payload = JSONObject()
            .put("challengeId", challengeId)
            .put("deviceId", deviceId)
            .put("signature", DeviceKey.signChallenge(challenge))
        val result = when (mode) {
            "REGISTER" -> {
                if (!allowRegistration) {
                    throw ApiException("This device is not registered. Sign in to register it again.")
                }
                post("/api/student-portal/mobile/register", payload.put("publicKey", DeviceKey.publicKeyBase64()))
            }
            "LOGIN" -> post("/api/student-portal/mobile/login", payload)
            else -> throw ApiException("The server returned an unsupported device sign-in mode.")
        }
        val token = result.optString("token")
        if (token.isBlank()) throw ApiException("The server did not return an access token.")
        store.put(KEY_TOKEN, token)
        store.put(KEY_ENROLLMENT, enrollmentNo)
        store.put(KEY_DEVICE_ID, deviceId)
        return token
    }

    fun sendAttendance(location: Location): AttendanceResult {
        val enrollmentNo = store.get(KEY_ENROLLMENT) ?: throw ApiException("Sign in again before tracking attendance.")
        val deviceId = store.get(KEY_DEVICE_ID) ?: throw ApiException("This device registration is missing. Sign in again.")
        val body = locationPayload(location)
        var token = store.get(KEY_TOKEN) ?: authenticate(enrollmentNo, deviceId, allowRegistration = false)
        var response = postAttendance(body, token)
        if (response.first == 401) {
            token = authenticate(enrollmentNo, deviceId, allowRegistration = false)
            response = postAttendance(body, token)
        }
        if (response.first !in 200..299) throw ApiException(messageFrom(response.second, response.first))
        val result = try {
            JSONObject(response.second)
        } catch (_: Exception) {
            throw ApiException("Attendance server returned an unreadable response.")
        }
        val records = result.optJSONArray("records")
            ?: throw ApiException("Attendance server returned no attendance records field.")
        return if (records.length() == 0) {
            AttendanceResult.NO_NEW_MARK
        } else {
            AttendanceResult.MARKED
        }
    }

    private fun locationPayload(location: Location): JSONObject = JSONObject()
        .put("latitude", location.latitude)
        .put("longitude", location.longitude)
        .put("accuracy", location.accuracy.toDouble())
        .put("timestamp", location.time)
        .let { JSONObject().put("location", it) }

    private fun postAttendance(body: JSONObject, token: String): Pair<Int, String> {
        val request = Request.Builder()
            .url(BuildConfig.API_BASE_URL + "/api/student-portal/mobile/attendance/auto")
            .header("Authorization", "Bearer $token")
            .post(body.toString().toRequestBody(jsonType))
            .build()
        return execute(request)
    }

    private fun post(path: String, body: JSONObject): JSONObject {
        val request = Request.Builder()
            .url(BuildConfig.API_BASE_URL + path)
            .post(body.toString().toRequestBody(jsonType))
            .build()
        val (status, response) = execute(request)
        if (status !in 200..299) throw ApiException(messageFrom(response, status))
        return try {
            JSONObject(response)
        } catch (_: Exception) {
            throw ApiException("The server returned an unreadable response.")
        }
    }

    private fun execute(request: Request): Pair<Int, String> {
        try {
            client.newCall(request).execute().use { response ->
                return response.code to (response.body?.string().orEmpty())
            }
        } catch (error: IOException) {
            throw ApiException("Could not reach the attendance server. Check your connection and try again.")
        }
    }

    private fun messageFrom(body: String, status: Int): String {
        val message = try {
            JSONObject(body).optString("message")
        } catch (_: Exception) {
            ""
        }
        return message.ifBlank { "Attendance server request failed (HTTP $status)." }
    }

    companion object {
        const val KEY_TOKEN = "token"
        const val KEY_ENROLLMENT = "enrollment"
        const val KEY_DEVICE_ID = "device_id"

        fun newDeviceId(): String = UUID.randomUUID().toString()
    }
}

enum class AttendanceResult { NO_NEW_MARK, MARKED }

class ApiException(message: String) : Exception(message)
