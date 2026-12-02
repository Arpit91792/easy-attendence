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
- The initial Super Admin is created by the explicit `npm run create-admin`
  command; there is no public registration or hard-coded seed account.
- **No Trust in Device Name Alone**: BLE advertisements carry a dedicated Service UUID and a short-lived, cryptographically random session identifier validated server-side.
- **RSSI Proximity Estimation**: RSSI is used as an approximate proximity signal with configurable thresholds, never as proof of exact physical location.
- **One Device – One Attendance**: Enforced via authenticated device enrollment (`Device` collection) and unique compound MongoDB indexes on `(sessionId, studentId)` and `(sessionId, deviceId)`.
- **Browser BLE Fallback**: Web Bluetooth (`navigator.bluetooth`) is capability-checked; unsupported browsers/devices receive a clear fallback path.

## Current Implementation Boundary
The frontend dashboard and initial authentication foundation exist. Attendance,
BLE, device enrollment, reporting, and Android behavior described above are
target design only and must not be treated as implemented or production-tested.
