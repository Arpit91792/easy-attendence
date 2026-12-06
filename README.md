# SmartAttend – Bluetooth-Based Smart College Attendance Management System

SmartAttend is being developed phase by phase. The repository includes an
Atlas-backed class and attendance-session workflow, a dedicated student portal,
a teacher BLE broadcaster scaffold, live session updates, and saved attendance
reports. It is not production-ready: enrollment-number-only student sign-in is
not strong authentication, and hardware, load, and full integration testing
remain unfinished.

## Project Structure

```text
smart-attendance/
  frontend/                   # React + Vite + TypeScript + Tailwind + shadcn-style UI + Framer Motion
  backend/                    # Node.js + Express + TypeScript + MongoDB + Socket.IO
  teacher-bluetooth-android/  # Android Kotlin BLE Broadcaster app
  documentation/              # Architecture, API, and BLE protocol docs
```

## Quick Start

Requirements: Node.js 20+ and npm. MongoDB Atlas is required for class and
attendance data.

### 1. Backend
```bash
cd backend
npm install
```

Create `backend/.env` from `.env.example`. For full functionality, set
`MONGODB_URI` to an Atlas `mongodb+srv://` connection string, configure strong
JWT secrets, and set `CLIENT_ORIGIN` to the frontend origin.
`STUDENT_SESSION_IDLE_MINUTES` controls the sliding student-session inactivity
timeout (default: 120 minutes).

For development sign-in without MongoDB, set `LOCAL_AUTH_ENABLED=true` and
provide a private `LOCAL_ADMIN_PASSWORD`. This starts the backend without Atlas
for local authentication, but class and attendance APIs remain unavailable
until MongoDB is configured. Login throttling is bypassed only in this
development mode; production remains rate-limited. Do not enable local
authentication in production.
Start the backend:

```bash
npm run dev
```

`CLIENT_ORIGIN` must contain the exact frontend origin (comma-separated for
multiple trusted origins). Production authentication cookies require HTTPS.
For Render deployments, set it to the exact Vercel frontend origin, such as
`https://your-app.vercel.app`; do not use a wildcard when credentials are enabled.
In Vercel, set `VITE_API_URL` to the Render API URL ending in `/api` and
`VITE_SOCKET_URL` to the Render backend origin (for example,
`https://easy-attendence.onrender.com`). When `VITE_SOCKET_URL` is omitted, the
frontend derives the Socket.IO origin from `VITE_API_URL`.

The backend root (`/`) returns a simple API liveness response. `/api/health`
reports server health and whether MongoDB is connected.

To create the initial Super Admin in Atlas, set `LOCAL_ADMIN_EMAIL`,
`LOCAL_ADMIN_NAME`, and `LOCAL_ADMIN_PASSWORD` in `backend/.env`, then run:

```bash
cd backend
npm run create-admin
```

The script updates the existing Super Admin if one is present, or creates one
if not. It refuses to use an email already assigned to another account.
`ADMIN_EMAIL`, `ADMIN_NAME`, and `ADMIN_PASSWORD` environment variables can
override the corresponding `.env` values for one-off seeding.

### 2. Frontend
```bash
cd frontend
npm install
npm run dev
```

Create `frontend/.env` from `.env.example` if the API is not at
`http://localhost:5000/api`.

### 3. Checks

```bash
cd frontend
npm run build

cd ..\backend
npm run build
```

## Implemented

- React + Vite + TypeScript dashboard shell, responsive navigation, themes, and
  placeholder module workspaces.
- Express API with security headers, CORS allow-list, request rate limiting, and
  health endpoint.
- Phase 2 authentication foundation: bcrypt password hashes, role-based users,
  httpOnly access/refresh cookies, rotating persisted refresh sessions,
  revocation, guarded admin account creation, activation/deactivation, and
  password changes.
- Frontend session restoration and protected routes for Super Admin and Teacher.
- Dedicated `/student` sign-in and `/student/dashboard`, plus an Admin-only
  Register Students page backed by the existing Student and Enrollment records.
  Students added through the Admin registration form receive portal access;
  roster-only records require an Admin to explicitly enable portal access.
- Student sessions use an opaque cryptographically random HttpOnly cookie,
  persist only its SHA-256 hash on the Student record, allow one active session
  per student through an atomic MongoDB update, and expire after a configurable
  idle period. Admin revoke/deactivate and student logout invalidate the session
  server-side. The enrollment-number-only sign-in is a single factor; no OTP
  delivery provider is configured.
- Atlas-backed classes, subjects, student enrollments, reusable attendance
  sessions, session roster snapshots, and unique per-session attendance records.
- Teacher class attendance page with live Socket.IO updates, session controls,
  enrollment-number validation, QR/link sharing, and PDF/Excel report downloads.
  Classes without a subject automatically receive a hidden General Attendance
  subject when their first session starts.
- Student check-in requires a registered student session and scanning a
  teacher-displayed QR code that changes
  every second, using Google Chrome on desktop, Android, or identifiable Chrome
  on iOS. Browser-brand detection is a fail-closed convenience check, not a
  tamper-proof security boundary; the backend validates QR signatures, session
  state, and the 10-second QR lifetime. The server verifies that the logged-in
  student's enrollment is active in the class before attendance is marked; GPS
  is verified against the configured geofence when enabled. BLE is not required
  for QR check-in.
- Ending a session expires its link, marks remaining enrolled students absent,
  and updates the teacher view in real time.
- The rotating QR check-in works without an app. The optional Android teacher
  BLE broadcaster is only needed for BLE-signal verification.
- Student attendance check-in continues to use this repository's current
  rotating-QR workflow; a Class Code workflow is not present in the current
  implementation.

## Still to implement

- Forgot-password email delivery and account invitations/activation workflow.
- Automated role/auth integration tests.
- Bulk student imports and broader administrative management workflows.
- Stronger student authentication such as one-time verification through a
  configured email/SMS provider. Browser-brand detection is a compatibility
  check, not a security boundary.
- BLE payload challenge/response hardening. Broadcast payloads and
  client-reported RSSI are not proof of physical presence and must not be used
  as a production security boundary.
- Native student BLE scanner apps for platforms that do not support browser BLE,
  if device-level verification is required there, and a background-capable
  Android broadcaster service.
- Atlas integration tests, concurrent-load tests, Android build verification,
  real-device BLE testing, and production security review.
