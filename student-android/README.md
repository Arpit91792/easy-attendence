# Student Android app

Standalone native Android student app. Open `student-android/` in Android Studio and run the `app` configuration. It requires Android 8.0 (API 26) or newer. The default API URL is `https://easy-attendence-frontend.vercel.app`; override it in `gradle.properties` with `STUDENT_API_BASE_URL=https://your-api.example` or pass `-PSTUDENT_API_BASE_URL=...` to Gradle.

Sign in with the enrollment number to register this device or sign in with its existing registration. The app creates a P-256 signing key in Android Keystore and stores the enrollment number, device ID, and token encrypted with an Android Keystore AES key.

Only one device registration is active per student. If the student is already registered in the browser or on another device, an administrator must revoke that registration before this app can be registered.

Automatic attendance is off until the student explicitly enables it. Enabling it requires precise location and, on Android 10+, background location; Android 13+ also requires notification permission. Android may ask for background location separately or require enabling it in Settings. While enabled, a location foreground service shows an ongoing notification and checks for attendance at most once every 30 seconds. The student can disable tracking from the app or notification, or log out to stop tracking and clear the access token; the device key and ID stay on the phone so the student can sign in again without losing its registration. Location updates are sent only after opt-in; the request uses the API's `{location: {latitude, longitude, accuracy, timestamp}}` body, and the server decides whether an active geofenced session can be marked. A successful response with no records means no new mark was due.

Android power management, device vendor restrictions, revoked permissions, loss of connectivity, and OS force-stop can interrupt location work. Background execution is not guaranteed after an OS force-stop; reopen the app and opt in again if tracking has stopped.
