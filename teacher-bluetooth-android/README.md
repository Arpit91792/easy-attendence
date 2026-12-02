# Teacher BLE Broadcaster (Android)

Native Kotlin app for teacher sign-in, active attendance-session selection, and BLE service-data advertising.

## Open and run

1. Open this directory in Android Studio (Android Studio Koala or newer) and allow Gradle sync. Use JDK 17 and install Android SDK 35 if prompted.
2. Set the API origin in `gradle.properties` or pass `-PTEACHER_API_BASE_URL=https://your-api.example`. The default is `http://10.0.2.2:5000` for an Android emulator talking to a host machine. Use your HTTPS API URL for deployed environments.
3. Run the `app` configuration on an Android 8.0+ device with BLE advertising support and sign in with a teacher account. Keep the app open in the foreground while using the website. When an attendance session starts, the app automatically selects the newest active session, requests Bluetooth permission if needed, and starts broadcasting after permission is granted. **Start selected broadcast** remains available for retries.

Debug builds permit cleartext HTTP for local emulator development; release builds do not. Configure a trusted HTTPS endpoint for production. Auth cookies are retained in a shared in-memory cookie jar for the lifetime of the app process; credentials are not stored.

The app posts `/api/auth/login`, polls `/api/attendance/teacher/sessions/active`, and retrieves broadcaster configuration from `/api/attendance/sessions/{id}/broadcaster`. It advertises only the returned service UUID and service-data bytes (no device name or student data). The website reports broadcasting only after the Android app confirms that BLE advertising started. The app reports failures and unsupported/disabled Bluetooth states rather than assuming success. Advertising stops on the stop button, session expiry, when the session is no longer returned by the active-session API, or when the Activity leaves the foreground.

The API must allow Android's cookie-based authentication and return the documented response fields. This scaffold has not been built or device-tested.
