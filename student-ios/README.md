# Student Attendance for iOS

This standalone SwiftUI app registers/signs in with the mobile student portal and optionally submits location updates for automatic attendance.

## Open and run

Open `StudentAttendance.xcodeproj` in Xcode, select the `StudentAttendance` scheme, set a development team under Signing & Capabilities, and run on a supported iPhone. The deployment target is iOS 16. The API base URL defaults to `https://easy-attendence-frontend.vercel.app` and can be changed in the app (HTTPS required).

## Sign-in and privacy

Enter an enrollment number and tap **Register / sign in**. The app requests a server challenge, signs the challenge with a persistent P-256 key, then registers the public key or logs in. The private key is stored in Keychain; the app uses Secure Enclave storage when available and falls back to a device-only Keychain key. The access token is also stored in Keychain and renewed through the same challenge flow if an attendance request returns 401. Requests are native JSON requests and do not send a browser `Origin` header.

Only one device registration is active per student. If the student is already registered in the browser or on another device, an administrator must revoke that registration before this app can be registered.

Automatic attendance is **off until explicitly enabled**. Enabling it requests Always location access; the app does not start location updates or submit coordinates until both opt-in and Always permission are present. While enabled, Core Location background updates are sent to `/api/student-portal/mobile/attendance/auto` no more often than once every 30 seconds. The backend decides whether an active enrolled geofenced session can be marked. Disable automatic attendance in the app to stop location updates.

Background location is inherently best-effort: iOS may suspend or terminate the app, and location updates cannot be guaranteed after the user force-quits it. Keep location permissions and Background Modes enabled for the app target when signing/building.

## Build status

This project was authored in a non-macOS environment and has not been built or tested with Xcode.
