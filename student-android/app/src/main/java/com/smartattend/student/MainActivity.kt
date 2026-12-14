package com.smartattend.student

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class MainActivity : ComponentActivity() {
    private lateinit var store: SecureStore
    private var enrollment by mutableStateOf("")
    private var signedIn by mutableStateOf(false)
    private var tracking by mutableStateOf(false)
    private var busy by mutableStateOf(false)
    private var message by mutableStateOf("")
    private var permissionStage by mutableStateOf("")

    private val foregroundLocationPermission = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        if (results[Manifest.permission.ACCESS_FINE_LOCATION] == true) {
            requestBackgroundPermissionOrContinue()
        } else {
            permissionStage = ""
            message = "Precise location permission is required for automatic attendance."
        }
    }
    private val backgroundLocationPermission = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) requestNotificationPermissionOrStart()
        else {
            permissionStage = ""
            message = "Allow background location in Android Settings to keep opted-in attendance checks active."
        }
    }
    private val notificationPermission = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) enableTracking()
        else {
            permissionStage = ""
            message = "Notification permission is required to show the ongoing tracking notification."
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = SecureStore(this)
        enrollment = store.get(AttendanceApi.KEY_ENROLLMENT).orEmpty()
        signedIn = !store.get(AttendanceApi.KEY_TOKEN).isNullOrBlank()
        tracking = store.get(KEY_TRACKING) == "true"
        setContent {
            MaterialTheme {
                Surface(modifier = Modifier.fillMaxSize()) {
                    Column(
                        modifier = Modifier.fillMaxSize().padding(24.dp),
                        verticalArrangement = Arrangement.Center
                    ) {
                        Text("Student Attendance", style = MaterialTheme.typography.headlineMedium)
                        Spacer(Modifier.height(20.dp))
                        if (!signedIn) {
                            OutlinedTextField(
                                value = enrollment,
                                onValueChange = { enrollment = it },
                                label = { Text("Enrollment number") },
                                singleLine = true,
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Ascii),
                                modifier = Modifier.fillMaxWidth()
                            )
                            Spacer(Modifier.height(12.dp))
                            Button(
                                onClick = { signIn() },
                                enabled = !busy && enrollment.isNotBlank(),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text(if (busy) "Signing in…" else "Register / sign in")
                            }
                            Text(
                                "This device creates a P-256 signing key protected by Android Keystore.",
                                modifier = Modifier.padding(top = 12.dp)
                            )
                        } else {
                            Text("Signed in as ${store.get(AttendanceApi.KEY_ENROLLMENT).orEmpty()}")
                            Spacer(Modifier.height(20.dp))
                            Text("Background auto attendance")
                            Switch(
                                checked = tracking,
                                onCheckedChange = { enabled ->
                                    if (enabled) requestTrackingPermissions()
                                    else disableTracking()
                                }
                            )
                            Text(
                                "Location is used only after you opt in. Active geofenced sessions are checked by the server.",
                                modifier = Modifier.padding(top = 8.dp)
                            )
                            Spacer(Modifier.height(18.dp))
                            Button(onClick = { logout() }, enabled = !busy) {
                                Text("Log out")
                            }
                        }
                        if (message.isNotBlank()) {
                            Spacer(Modifier.height(16.dp))
                            Text(message, color = MaterialTheme.colorScheme.error)
                        }
                    }
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        if (::store.isInitialized) {
            tracking = store.get(KEY_TRACKING) == "true"
            signedIn = !store.get(AttendanceApi.KEY_TOKEN).isNullOrBlank()
            if (!signedIn) tracking = false
        }
    }

    private fun signIn() {
        val number = enrollment.trim()
        if (number.isEmpty()) {
            message = "Enter your enrollment number."
            return
        }
        busy = true
        message = ""
        lifecycleScope.launch {
            try {
                val token = withContext(Dispatchers.IO) {
                    val deviceId = store.get(AttendanceApi.KEY_DEVICE_ID) ?: AttendanceApi.newDeviceId()
                    AttendanceApi(store).authenticate(number, deviceId)
                }
                signedIn = token.isNotBlank()
                enrollment = number
                message = "Signed in successfully on this device."
            } catch (error: Exception) {
                message = error.message ?: "Sign-in failed. Check your connection and try again."
            } finally {
                busy = false
            }
        }
    }

    private fun requestTrackingPermissions() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            permissionStage = "foreground"
            foregroundLocationPermission.launch(
                arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
            )
        } else {
            requestBackgroundPermissionOrContinue()
        }
    }

    private fun requestBackgroundPermissionOrContinue() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_BACKGROUND_LOCATION) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            permissionStage = "background"
            backgroundLocationPermission.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
        } else {
            requestNotificationPermissionOrStart()
        }
    }

    private fun requestNotificationPermissionOrStart() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            permissionStage = "notifications"
            notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            enableTracking()
        }
    }

    private fun enableTracking() {
        permissionStage = ""
        try {
            store.put(KEY_TRACKING, "true")
            AttendanceLocationService.start(this)
            tracking = true
            message = "Auto attendance is on. Use the switch or notification to stop."
        } catch (_: Exception) {
            store.put(KEY_TRACKING, "false")
            tracking = false
            message = "Could not start the location foreground service. Check location and notification settings."
        }
    }

    private fun disableTracking() {
        store.put(KEY_TRACKING, "false")
        tracking = false
        try {
            AttendanceLocationService.stop(this)
            message = "Auto attendance is off. Location updates have stopped."
        } catch (_: Exception) {
            message = "Auto attendance is off, but Android could not stop the service. Reopen the app and try again."
        }
    }

    private fun logout() {
        disableTracking()
        try {
            AttendanceLocationService.stop(this)
        } catch (_: Exception) {
            // Continue clearing local credentials even if the service cannot be contacted.
        }
        store.remove(AttendanceApi.KEY_TOKEN)
        enrollment = store.get(AttendanceApi.KEY_ENROLLMENT).orEmpty()
        signedIn = false
        tracking = false
        message = "Signed out. This device registration is kept so you can sign in again."
    }

    companion object {
        private const val KEY_TRACKING = "tracking_enabled"
    }
}
