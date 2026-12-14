package com.smartattend.student

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

class AttendanceLocationService : Service(), LocationListener {
    private lateinit var locationManager: LocationManager
    private lateinit var store: SecureStore
    private lateinit var executor: ExecutorService
    private var lastAcceptedElapsed = 0L

    override fun onCreate() {
        super.onCreate()
        store = SecureStore(this)
        locationManager = getSystemService(Context.LOCATION_SERVICE) as LocationManager
        executor = Executors.newSingleThreadExecutor()
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopTracking()
            return START_NOT_STICKY
        }
        if (store.get(KEY_TRACKING) != "true") {
            stopSelf()
            return START_NOT_STICKY
        }
        startForeground(NOTIFICATION_ID, notification("Waiting for location updates"))
        if (!hasRequiredLocationPermission()) {
            reportFailure("Location permission is missing. Re-enable tracking from the app.")
            stopTracking(keepNotification = true)
            return START_NOT_STICKY
        }
        try {
            val providers = locationManager.getProviders(true)
                .filter { it == LocationManager.GPS_PROVIDER || it == LocationManager.NETWORK_PROVIDER }
            if (providers.isEmpty()) {
                reportFailure("Turn on device location to use automatic attendance.")
                stopTracking(keepNotification = true)
                return START_NOT_STICKY
            }
            providers.forEach { provider ->
                locationManager.requestLocationUpdates(provider, MIN_UPDATE_INTERVAL_MS, 0f, this)
            }
        } catch (_: SecurityException) {
            reportFailure("Location permission was denied. Re-enable tracking from the app.")
            stopTracking(keepNotification = true)
            return START_NOT_STICKY
        } catch (_: RuntimeException) {
            reportFailure("Could not start location tracking. Check device location settings.")
            stopTracking(keepNotification = true)
            return START_NOT_STICKY
        }
        return START_STICKY
    }

    override fun onLocationChanged(location: Location) {
        val now = SystemClock.elapsedRealtime()
        synchronized(this) {
            if (now - lastAcceptedElapsed < MIN_UPDATE_INTERVAL_MS) return
            lastAcceptedElapsed = now
        }
        executor.execute {
            try {
                when (AttendanceApi(store).sendAttendance(location)) {
                    AttendanceResult.MARKED -> updateNotification("Attendance marked for an active session")
                    AttendanceResult.NO_NEW_MARK -> updateNotification("Tracking is on; no new attendance mark")
                }
            } catch (error: Exception) {
                updateNotification(error.message ?: "Attendance request failed. Check your connection.")
            }
        }
    }

    override fun onProviderDisabled(provider: String) {
        updateNotification("Device location is off. Turn it on to resume attendance checks.")
    }

    override fun onProviderEnabled(provider: String) {
        updateNotification("Tracking is on; waiting for location updates")
    }

    @Deprecated("Deprecated in Android")
    override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) = Unit

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        try {
            locationManager.removeUpdates(this)
        } catch (_: Exception) {
            // The service may be destroyed after permissions have changed.
        }
        executor.shutdownNow()
        super.onDestroy()
    }

    private fun hasRequiredLocationPermission(): Boolean {
        val fineGranted = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED
        val backgroundGranted = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q ||
            ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_BACKGROUND_LOCATION) ==
            PackageManager.PERMISSION_GRANTED
        return fineGranted && backgroundGranted
    }

    private fun stopTracking(keepNotification: Boolean = false) {
        store.put(KEY_TRACKING, "false")
        stopForeground(if (keepNotification) STOP_FOREGROUND_DETACH else STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun reportFailure(message: String) {
        updateNotification(message)
    }

    private fun updateNotification(message: String) {
        val manager = getSystemService(NotificationManager::class.java)
        manager.notify(NOTIFICATION_ID, notification(message))
    }

    private fun notification(message: String): Notification {
        val stopIntent = PendingIntent.getService(
            this,
            1,
            Intent(this, AttendanceLocationService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val openIntent = PendingIntent.getActivity(
            this,
            2,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentTitle("Student attendance tracking")
            .setContentText(message)
            .setStyle(NotificationCompat.BigTextStyle().bigText(message))
            .setContentIntent(openIntent)
            .addAction(0, "Stop tracking", stopIntent)
            .setOngoing(store.get(KEY_TRACKING) == "true")
            .setOnlyAlertOnce(true)
            .build()
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "Attendance tracking", NotificationManager.IMPORTANCE_LOW)
            )
        }
    }

    companion object {
        const val ACTION_START = "com.smartattend.student.START_TRACKING"
        private const val ACTION_STOP = "com.smartattend.student.STOP_TRACKING"
        private const val KEY_TRACKING = "tracking_enabled"
        private const val CHANNEL_ID = "attendance_tracking"
        private const val NOTIFICATION_ID = 47
        private const val MIN_UPDATE_INTERVAL_MS = 30_000L

        fun start(context: Context) {
            val intent = Intent(context, AttendanceLocationService::class.java).setAction(ACTION_START)
            ContextCompat.startForegroundService(context, intent)
        }

        fun stop(context: Context) {
            context.startService(Intent(context, AttendanceLocationService::class.java).setAction(ACTION_STOP))
        }
    }
}
