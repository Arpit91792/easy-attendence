# SmartAttend – Bluetooth-Based Smart College Attendance Management System

SmartAttend is being developed phase by phase. The repository includes an
Atlas-backed class and attendance-session workflow, a teacher BLE broadcaster
scaffold, live session updates, saved attendance reports, and a device-bound
student attendance portal. It is not production-ready: hardware testing, load
testing, and several administrative workflows remain unfinished. Browser BLE
scanning is limited to supported browsers and devices.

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
- Atlas-backed classes, subjects, student enrollments, reusable attendance
  sessions, session roster snapshots, and unique per-session attendance records.
- Teacher class attendance page with live Socket.IO updates, session controls,
  enrollment-number validation, QR/link sharing, and PDF/Excel report downloads.
  Teachers can type a subject label for each session, with assigned subjects
  offered as suggestions; custom labels do not modify class subject assignments.
  The duration selector includes 30-second and 1-minute options. Older clients
  that omit a subject continue to use the General Attendance fallback.
- QR/link check-in uses a teacher-displayed code that changes every second,
  using Google Chrome on desktop, Android, or identifiable Chrome on iOS.
  Browser-brand detection is a fail-closed convenience check, not a tamper-proof
  security boundary; the backend validates QR signatures, session state, and the
  10-second QR lifetime. Enrollment is checked before attendance is marked.
- Teachers also receive a four-digit attendance code when starting a class
  session. An authenticated student can enter it in the Student Portal instead
  of scanning the QR code. The code only works for an active session and the
  student's enrolled class; configured GPS geofencing is still enforced.
- Students signed in to the Student Portal on their registered Chrome device
  can be marked automatically for active geofenced classes when their reported
  location is inside the configured boundary. Classes can use the existing
  5–50 metre radius circle or a four-corner polygon selected on the map; polygon
  corners must form a non-crossing boundary and fit within 100 metres of each
  other. Location permission must be allowed and the portal must remain open;
  the code and QR options remain available as fallbacks. Browser-reported GPS
  does not prove physical presence perfectly.
- Optional native student apps are available in `student-android/` and
  `student-ios/` for opted-in background geofence checks when the website is
  closed. Students must explicitly enable tracking and grant the platform's
  background-location permissions; Android shows a persistent notification.
  Background delivery is best-effort and is not guaranteed after an OS force-stop.
  The backend must be deployed with the mobile student challenge, token, and
  attendance endpoints before these apps can be used. Each student still has one
  active device registration; students already registered in the browser need an
  administrator to revoke that binding before registering a native app.
- Ending a session expires its link, marks remaining enrolled students absent,
  and updates the teacher view in real time.
- Student Portal is available at
  `https://easy-attendence-frontend.vercel.app/student`. Students authenticate
  with their enrollment number and a P-256 browser device credential. The
  first login automatically binds that browser to the existing student record;
  the private key remains in browser IndexedDB. This initial claim uses the
  enrollment number alone and does not prove the claimant's identity, so anyone
  who knows an unclaimed enrollment number could claim it first. An administrator
  can revoke the binding from the Students page; revocation is audited and
  preserves class enrollments and attendance history. Removing a student's last
  active class enrollment deactivates that device binding while preserving its
  history, so the same browser can register again if the student is later added
  back.
- The student dashboard derives totals from completed `ENDED` and `EXPIRED`
  class sessions, uses each session's enrollment snapshot, and counts missing
  Present records as Absent. Active sessions, non-class events, and sessions
  without student eligibility are excluded. History timestamps are displayed
  in Asia/Kolkata time.
- The rotating QR check-in works without an app. The optional Android teacher
  BLE broadcaster is only needed for BLE-signal verification.

## Still to implement

- Forgot-password email delivery and account invitations/activation workflow.
- Automated role/auth integration tests.
- BLE payload challenge/response hardening. Broadcast payloads and
  client-reported RSSI are not proof of physical presence and must not be used
  as a production security boundary.

The rotating QR attendance check-in uses a separate attendance browser identity;
it is not the student's Student Portal login credential.

### Student device setup

1. Deploy the backend and frontend with the existing MongoDB, JWT, Vercel, and
   Render configuration described above. MongoDB startup creates the student
   login-challenge TTL index and attendance-history indexes.
2. Share the `/student` link. The student enters their enrollment number in
    Google Chrome; the first successful claim automatically creates and binds
    the device credential. The student should avoid Incognito/private browsing
    and never clear the browser's site data because the private key is stored
    locally in IndexedDB.
3. Later logins must use the same Chrome profile and device. An administrator
    can find the student on the Admin **Students** page and revoke an active
    registration. This permits a new first claim; the revoked device cannot log
    in, and existing student records and attendance remain unchanged.
- Native student BLE scanner apps for platforms that do not support browser BLE,
  if device-level verification is required there, and a background-capable
  Android broadcaster service.
- Atlas integration tests, concurrent-load tests, Android build verification,
  real-device BLE testing, and production security review.
