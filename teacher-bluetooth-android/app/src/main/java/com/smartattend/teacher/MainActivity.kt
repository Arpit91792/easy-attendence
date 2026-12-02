package com.smartattend.teacher

import android.Manifest
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseSettings
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.time.Duration
import java.time.Instant
import java.time.format.DateTimeParseException

private data class AppState(
    val email: String = "",
    val password: String = "",
    val loggedIn: Boolean = false,
    val loading: Boolean = false,
    val sessions: List<ActiveSession> = emptyList(),
    val selectedSessionId: String? = null,
    val broadcasting: Boolean = false,
    val status: String = "Sign in to load active sessions.",
    val error: String? = null
)

class MainActivity : ComponentActivity() {
    private val api = AttendanceApi.shared
    private lateinit var bleBroadcaster: BleBroadcaster
    private var appState by mutableStateOf(AppState())
    private var pendingConfig: Pair<ActiveSession, BroadcasterConfig>? = null
    private var activeSession: ActiveSession? = null
    private var expiryJob: Job? = null
    private var monitorJob: Job? = null
    private var sessionPollingJob: Job? = null
    private var callback: AdvertiseCallback? = null
    private var pendingBroadcastStart = false
    private var lastAutoStartSessionId: String? = null
    private var activityStarted = false

    private val permissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { results ->
            val allGranted = requiredPermissions().all { permission ->
                results[permission] == true || ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED
            }
            val pending = pendingConfig
            pendingConfig = null
            if (allGranted && pending != null) {
                beginAdvertising(pending.first, pending.second)
            } else if (pending != null) {
                appState = appState.copy(
                    status = "Bluetooth permission required.",
                    error = "Grant the requested Bluetooth permission to start broadcasting."
                )
            }
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        bleBroadcaster = BleBroadcaster(this)
        setContent {
            MaterialTheme {
                Surface(modifier = Modifier.fillMaxSize()) {
                    TeacherScreen(
                        state = appState,
                        onEmailChange = { appState = appState.copy(email = it, error = null) },
                        onPasswordChange = { appState = appState.copy(password = it, error = null) },
                        onLogin = ::login,
                        onRefresh = ::loadSessions,
                        onSelectSession = { id ->
                            appState = appState.copy(selectedSessionId = id, error = null)
                        },
                        onStart = ::requestBroadcast,
                        onStop = { stopBroadcast(reportStopped = true, status = "Broadcast stopped.") },
                        onLogout = ::logout
                    )
                }
            }
        }
    }

    private fun login() {
        val email = appState.email.trim()
        val password = appState.password
        if (email.isBlank() || password.isBlank()) {
            appState = appState.copy(error = "Enter both email and password.")
            return
        }
        appState = appState.copy(loading = true, error = null, status = "Signing in…")
        lifecycleScope.launch {
            try {
                api.login(email, password)
                appState = appState.copy(
                    loggedIn = true,
                    password = "",
                    loading = false,
                    status = "Signed in. Waiting for attendance sessions…"
                )
                startSessionPolling()
            } catch (error: Exception) {
                appState = appState.copy(loading = false, status = "Sign-in failed.", error = error.message ?: "Unable to sign in.")
            }
        }
    }

    private fun loadSessions() {
        if (!appState.loggedIn) return
        appState = appState.copy(loading = true, error = null)
        lifecycleScope.launch {
            refreshSessions(showLoading = true)
        }
    }

    private fun startSessionPolling() {
        if (!appState.loggedIn || sessionPollingJob?.isActive == true) return
        sessionPollingJob = lifecycleScope.launch {
            while (isActive && appState.loggedIn) {
                refreshSessions(showLoading = false)
                delay(5_000)
            }
        }
    }

    private suspend fun refreshSessions(showLoading: Boolean) {
        try {
            val sessions = api.activeSessions()
            val selectedStillExists = sessions.any { it.id == appState.selectedSessionId }
            appState = appState.copy(
                loading = if (showLoading) false else appState.loading,
                sessions = sessions,
                selectedSessionId = if (selectedStillExists) appState.selectedSessionId else sessions.firstOrNull()?.id,
                status = if (
                    appState.broadcasting ||
                    callback != null ||
                    pendingConfig != null ||
                    pendingBroadcastStart
                ) {
                    appState.status
                } else if (sessions.isEmpty()) {
                    "Waiting for an attendance session to start from the website."
                } else if (lastAutoStartSessionId == sessions.firstOrNull()?.id && appState.error != null) {
                    appState.status
                } else {
                    "Attendance session found. Preparing Bluetooth broadcast…"
                }
            )

            val currentSession = activeSession
            if (currentSession != null && sessions.none { it.id == currentSession.id }) {
                stopBroadcast(reportStopped = true, status = "Broadcast stopped by the server.")
            }

            val newestSession = sessions.firstOrNull()
            if (
                newestSession != null &&
                activityStarted &&
                activeSession == null &&
                callback == null &&
                pendingConfig == null &&
                !pendingBroadcastStart &&
                newestSession.id != lastAutoStartSessionId
            ) {
                lastAutoStartSessionId = newestSession.id
                startBroadcast(newestSession)
            }
        } catch (error: Exception) {
            appState = appState.copy(
                loading = if (showLoading) false else appState.loading,
                status = "Unable to load active sessions.",
                error = error.message ?: "The active-session request failed."
            )
        }
    }

    private fun requestBroadcast() {
        val session = appState.sessions.firstOrNull { it.id == appState.selectedSessionId }
        if (session == null) {
            appState = appState.copy(error = "Select an active session first.")
            return
        }
        startBroadcast(session)
    }

    private fun startBroadcast(session: ActiveSession) {
        if (
            !activityStarted ||
            pendingBroadcastStart ||
            pendingConfig != null ||
            callback != null ||
            activeSession != null
        ) return
        pendingBroadcastStart = true
        appState = appState.copy(loading = true, error = null, status = "Loading broadcaster settings…")
        lifecycleScope.launch {
            try {
                val config = api.broadcaster(session.id)
                if (!activityStarted) return@launch
                if (expiryInstant(config.expiresAt) <= Instant.now()) {
                    throw IllegalStateException("This attendance session has expired.")
                }
                val missing = requiredPermissions().filter {
                    ContextCompat.checkSelfPermission(this@MainActivity, it) != PackageManager.PERMISSION_GRANTED
                }
                if (missing.isNotEmpty()) {
                    pendingConfig = session to config
                    appState = appState.copy(loading = false, status = "Bluetooth permission is required.")
                    permissionLauncher.launch(missing.toTypedArray())
                } else {
                    beginAdvertising(session, config)
                }
            } catch (error: Exception) {
                appState = appState.copy(
                    loading = false,
                    status = "Unable to prepare broadcaster.",
                    error = error.message ?: "The broadcaster request failed."
                )
            } finally {
                pendingBroadcastStart = false
            }
        }
    }

    private fun beginAdvertising(session: ActiveSession, config: BroadcasterConfig) {
        if (!activityStarted || isFinishing || isDestroyed) return
        val expiresAt = try {
            expiryInstant(config.expiresAt)
        } catch (error: Exception) {
            appState = appState.copy(loading = false, status = "Invalid session expiry.", error = error.message)
            return
        }
        if (!expiresAt.isAfter(Instant.now())) {
            appState = appState.copy(loading = false, status = "Session expired.", error = "Choose another active session.")
            return
        }

        val advertiseCallback = object : AdvertiseCallback() {
            override fun onStartSuccess(settingsInEffect: AdvertiseSettings) {
                runOnUiThread {
                    if (callback !== this || isFinishing || isDestroyed) {
                        bleBroadcaster.stop()
                        return@runOnUiThread
                    }
                    callback = this
                    activeSession = session
                    appState = appState.copy(
                        loading = false,
                        broadcasting = true,
                        status = "Broadcasting for ${session.className} · ${session.subjectName}.",
                        error = null
                    )
                    lifecycleScope.launch {
                        try {
                            api.setBroadcasting(session.id, true)
                            scheduleExpiry(session, expiresAt)
                            monitorSession(session)
                        } catch (error: Exception) {
                            stopBroadcast(
                                reportStopped = true,
                                status = "Broadcast stopped because the server could not confirm it.",
                                errorMessage = error.message ?: "Unable to update broadcaster status."
                            )
                        }
                    }
                }
            }

            override fun onStartFailure(errorCode: Int) {
                runOnUiThread {
                    if (callback !== this) return@runOnUiThread
                    callback = null
                    activeSession = null
                    appState = appState.copy(
                        loading = false,
                        broadcasting = false,
                        status = "BLE advertising failed.",
                        error = advertiseError(errorCode)
                    )
                }
            }
        }

        callback = advertiseCallback
        appState = appState.copy(loading = true, status = "Starting BLE advertising…", error = null)
        when (val result = bleBroadcaster.start(config, advertiseCallback)) {
            is BleStartResult.Started -> Unit
            is BleStartResult.Failed -> {
                callback = null
                appState = appState.copy(loading = false, status = "Bluetooth unavailable.", error = result.message)
            }
        }
    }

    private fun scheduleExpiry(session: ActiveSession, expiresAt: Instant) {
        expiryJob?.cancel()
        expiryJob = lifecycleScope.launch {
            val waitMillis = Duration.between(Instant.now(), expiresAt).toMillis().coerceAtLeast(0)
            delay(waitMillis)
            if (activeSession?.id == session.id) {
                stopBroadcast(reportStopped = true, status = "Broadcast stopped: session expired.")
            }
        }
    }

    private fun monitorSession(session: ActiveSession) {
        monitorJob?.cancel()
        monitorJob = lifecycleScope.launch {
            while (activeSession?.id == session.id) {
                delay(15_000)
                if (activeSession?.id != session.id) break
                try {
                    val sessions = api.activeSessions()
                    if (sessions.none { it.id == session.id }) {
                        stopBroadcast(reportStopped = true, status = "Broadcast stopped by the server.")
                        break
                    }
                } catch (error: Exception) {
                    stopBroadcast(
                        reportStopped = true,
                        status = "Broadcast stopped because the server could not be reached.",
                        errorMessage = error.message ?: "Unable to verify the active session."
                    )
                    break
                }
            }
        }
    }

    private fun stopBroadcast(reportStopped: Boolean, status: String, errorMessage: String? = null) {
        val session = activeSession
        val wasBroadcasting = appState.broadcasting || callback != null
        expiryJob?.cancel()
        monitorJob?.cancel()
        expiryJob = null
        monitorJob = null
        bleBroadcaster.stop()
        callback = null
        activeSession = null
        appState = appState.copy(
            loading = false,
            broadcasting = false,
            status = status,
            error = errorMessage
        )
        if (reportStopped && session != null && wasBroadcasting) {
            lifecycleScope.launch {
                try {
                    api.setBroadcasting(session.id, false)
                } catch (error: Exception) {
                    appState = appState.copy(
                        error = listOfNotNull(errorMessage, "Could not report stopped status: ${error.message}").joinToString(" ")
                    )
                }
            }
        }
    }

    private fun logout() {
        sessionPollingJob?.cancel()
        sessionPollingJob = null
        lastAutoStartSessionId = null
        stopBroadcast(reportStopped = true, status = "Signed out.")
        appState = AppState(status = "Signed out. Sign in to load active sessions.")
    }

    override fun onStart() {
        super.onStart()
        activityStarted = true
        startSessionPolling()
    }

    override fun onStop() {
        activityStarted = false
        sessionPollingJob?.cancel()
        sessionPollingJob = null
        if (appState.broadcasting || callback != null) {
            stopBroadcast(reportStopped = true, status = "Broadcast stopped because the app left the foreground.")
            lastAutoStartSessionId = null
        } else if (pendingBroadcastStart || pendingConfig != null) {
            pendingConfig = null
            lastAutoStartSessionId = null
        }
        super.onStop()
    }

    override fun onDestroy() {
        bleBroadcaster.stop()
        super.onDestroy()
    }

    private fun requiredPermissions(): Array<String> =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            arrayOf(Manifest.permission.BLUETOOTH_ADVERTISE, Manifest.permission.BLUETOOTH_CONNECT)
        } else {
            arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)
        }

    private fun expiryInstant(value: String): Instant = try {
        Instant.parse(value)
    } catch (error: DateTimeParseException) {
        throw IllegalStateException("The server returned an invalid expiry timestamp.")
    }

    private fun advertiseError(code: Int): String = when (code) {
        AdvertiseCallback.ADVERTISE_FAILED_ALREADY_STARTED -> "Advertising is already running."
        AdvertiseCallback.ADVERTISE_FAILED_DATA_TOO_LARGE -> "The service data is too large for BLE advertising."
        AdvertiseCallback.ADVERTISE_FAILED_FEATURE_UNSUPPORTED -> "This device does not support the requested advertising mode."
        AdvertiseCallback.ADVERTISE_FAILED_TOO_MANY_ADVERTISERS -> "The device has no available BLE advertising slot."
        AdvertiseCallback.ADVERTISE_FAILED_INTERNAL_ERROR -> "The Bluetooth system reported an internal error."
        else -> "Bluetooth advertising failed (code $code)."
    }
}

@Composable
private fun TeacherScreen(
    state: AppState,
    onEmailChange: (String) -> Unit,
    onPasswordChange: (String) -> Unit,
    onLogin: () -> Unit,
    onRefresh: () -> Unit,
    onSelectSession: (String) -> Unit,
    onStart: () -> Unit,
    onStop: () -> Unit,
    onLogout: () -> Unit
) {
    Column(
        modifier = Modifier.fillMaxSize().padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Text("Teacher BLE Broadcaster", style = MaterialTheme.typography.headlineSmall)
        Text("API: ${BuildConfig.API_BASE_URL}", style = MaterialTheme.typography.bodySmall)

        if (!state.loggedIn) {
            Text("Sign in with your teacher account.")
            OutlinedTextField(
                value = state.email,
                onValueChange = onEmailChange,
                label = { Text("Email") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            OutlinedTextField(
                value = state.password,
                onValueChange = onPasswordChange,
                label = { Text("Password") },
                visualTransformation = PasswordVisualTransformation(),
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            Button(onClick = onLogin, enabled = !state.loading) {
                Text("Sign in")
            }
        } else {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = onRefresh, enabled = !state.loading && !state.broadcasting) {
                    Text("Refresh sessions")
                }
                OutlinedButton(onClick = onLogout, enabled = !state.broadcasting && !state.loading) {
                    Text("Sign out")
                }
            }
            Text("Active attendance sessions", style = MaterialTheme.typography.titleMedium)
            Text(
                "Keep this app open. It automatically starts broadcasting for the newest session created on the website.",
                style = MaterialTheme.typography.bodySmall
            )
            LazyColumn(
                modifier = Modifier.weight(1f, fill = true),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                items(state.sessions, key = ActiveSession::id) { session ->
                    OutlinedButton(
                        onClick = { onSelectSession(session.id) },
                        enabled = !state.broadcasting,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(modifier = Modifier.fillMaxWidth()) {
                            Text(
                                (if (state.selectedSessionId == session.id) "Selected · " else "") +
                                    "${session.className} — ${session.subjectName}"
                            )
                            Text("Expires: ${session.expiresAt}", style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
            }
            if (state.broadcasting) {
                Button(onClick = onStop, modifier = Modifier.fillMaxWidth()) {
                    Text("Stop broadcast")
                }
            } else {
                Button(
                    onClick = onStart,
                    enabled = !state.loading && state.selectedSessionId != null,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text("Start selected broadcast")
                }
            }
        }

        if (state.loading) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                CircularProgressIndicator()
                Text("Please wait…")
            }
        }
        Text(state.status, style = MaterialTheme.typography.bodyMedium)
        state.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        Spacer(modifier = Modifier.height(2.dp))
    }
}
