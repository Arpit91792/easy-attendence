# SmartAttend System Architecture

## Overview
SmartAttend is a multi-role college attendance platform with:
1. **Web Frontend** (`frontend/`): React + Vite + TypeScript + Tailwind CSS + Framer Motion + Recharts + Socket.IO Client.
2. **Backend API & Realtime Server** (`backend/`): Node.js + Express + TypeScript + MongoDB (Mongoose) + Socket.IO.
3. **Teacher BLE Broadcaster** (`teacher-bluetooth-android/`): Android Kotlin application using `BluetoothLeAdvertiser` to broadcast cryptographically random session tokens.

## Security Principles
- Authentication uses bcrypt password hashes, short-lived JWT access cookies,
  rotating refresh tokens, and server-side refresh-session records. Refresh
  tokens are stored as SHA-256 hashes and revoked when rotated or logged out.
- User roles are checked server-side on every protected API request. Admin
  account creation and status changes are restricted to `SUPER_ADMIN`.
- Student portal sessions use a separate opaque, random, HttpOnly cookie. Only
  the SHA-256 token hash is stored on the existing Student record. Atomic
  conditional updates enforce one active session per student; protected student
  APIs extend an inactivity timeout and reject revoked, expired, or inactive
  accounts. Admins can revoke sessions or deactivate/reactivate registrations.
- The `/student` portal uses canonical Student and Enrollment records. Student
  dashboard APIs derive identity from the authenticated session and only return
  that student's profile and attendance. Enrollment-number-only login is weak
  single-factor authentication; no OTP delivery provider is configured.
- The Chrome browser check is a compatibility prompt only. User-Agent values
  can be spoofed and are not used to authorize access.
- The initial Super Admin is created by the explicit `npm run create-admin`
  command; there is no public registration or hard-coded seed account.
- **No Trust in Device Name Alone**: BLE advertisements carry a dedicated Service UUID and a short-lived, cryptographically random session identifier validated server-side.
- **RSSI Proximity Estimation**: RSSI is used as an approximate proximity signal with configurable thresholds, never as proof of exact physical location.
- **One Device – One Attendance**: Enforced via authenticated device enrollment (`Device` collection) and unique compound MongoDB indexes on `(sessionId, studentId)` and `(sessionId, deviceId)`.
- **Browser BLE Fallback**: Web Bluetooth (`navigator.bluetooth`) is capability-checked; unsupported browsers/devices receive a clear fallback path.

## Current Implementation Boundary
The frontend dashboard and role authentication are implemented, as are the
student portal, administrator student-registration management, permanent
student-device binding, and server-side student-session enforcement. Student
self-registration currently trusts submitted enrollment and profile details;
there is no OTP or institutional ownership verification, so this is not strong
identity proof. Device credentials are random, HttpOnly-cookie values stored
only as hashes; normal logout preserves the binding, while an Admin reset or
soft delete revokes it without deleting attendance history.

Student attendance summaries are derived from completed `ENDED`/`EXPIRED`
sessions and the session roster snapshot, with older empty snapshots falling
back to the student's active class enrollments. Active sessions and deleted
sessions are excluded; missing or non-present records count as absent.

Attendance uses the repository's current rotating QR workflow (not Class Code
attendance); geofencing and end-to-end integrations still need deployment-level
testing.
