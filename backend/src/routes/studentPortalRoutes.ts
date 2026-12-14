import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import {
  createStudentLoginChallengeHandler,
  createMobileStudentLoginChallengeHandler,
  getStudentAttendanceHistoryHandler,
  getStudentAttendanceSessionDetailHandler,
  getStudentAttendanceSummaryHandler,
  getStudentProfileHandler,
  getAdminStudentHandler,
  listAdminStudentsHandler,
  markStudentAttendanceWithCodeHandler,
  markStudentAttendanceFromGeofenceHandler,
  mobileStudentLoginHandler,
  registerMobileStudentFromDeviceHandler,
  registerStudentFromDeviceHandler,
  revokeStudentPortalRegistrationHandler,
  studentLoginHandler,
  studentLogoutHandler,
} from '../controllers/studentPortalController';
import { requireAuth, requireRole, requireStudentAuth } from '../middleware/auth';
import { asyncHandler } from '../middleware/asyncHandler';
import { requireChromeStudentBrowser } from '../middleware/requireChromeStudentBrowser';
import { requireDatabase } from '../middleware/requireDatabase';
import { requireTrustedOrigin } from '../middleware/requireTrustedOrigin';

const router = Router();
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many device verification attempts. Try again later.' },
});
const attendanceCodeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `student:${req.student?.studentId ?? 'unknown'}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many attendance code attempts. Try again later.' },
});
const geofenceAttendanceLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  keyGenerator: (req) => `student:${req.student?.studentId ?? 'unknown'}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many automatic attendance checks. Try again later.' },
});

router.use(requireTrustedOrigin);

router.post(
  '/login/challenge',
  requireDatabase,
  requireChromeStudentBrowser,
  loginLimiter,
  asyncHandler(createStudentLoginChallengeHandler)
);
router.post(
  '/login',
  requireDatabase,
  requireChromeStudentBrowser,
  loginLimiter,
  asyncHandler(studentLoginHandler)
);
router.post(
  '/register',
  requireDatabase,
  requireChromeStudentBrowser,
  loginLimiter,
  asyncHandler(registerStudentFromDeviceHandler)
);
router.post(
  '/mobile/login/challenge',
  requireDatabase,
  loginLimiter,
  asyncHandler(createMobileStudentLoginChallengeHandler)
);
router.post(
  '/mobile/login',
  requireDatabase,
  loginLimiter,
  asyncHandler(mobileStudentLoginHandler)
);
router.post(
  '/mobile/register',
  requireDatabase,
  loginLimiter,
  asyncHandler(registerMobileStudentFromDeviceHandler)
);
router.post('/logout', requireChromeStudentBrowser, asyncHandler(studentLogoutHandler));

router.get(
  '/admin/students',
  requireDatabase,
  requireAuth,
  requireRole('SUPER_ADMIN'),
  asyncHandler(listAdminStudentsHandler)
);
router.get(
  '/admin/students/:studentId',
  requireDatabase,
  requireAuth,
  requireRole('SUPER_ADMIN'),
  asyncHandler(getAdminStudentHandler)
);
router.delete(
  '/admin/students/:studentId/registration',
  requireDatabase,
  requireAuth,
  requireRole('SUPER_ADMIN'),
  asyncHandler(revokeStudentPortalRegistrationHandler)
);

router.get(
  '/me',
  requireDatabase,
  requireChromeStudentBrowser,
  requireStudentAuth,
  asyncHandler(getStudentProfileHandler)
);
router.post(
  '/attendance/code',
  requireDatabase,
  requireChromeStudentBrowser,
  requireStudentAuth,
  attendanceCodeLimiter,
  asyncHandler(markStudentAttendanceWithCodeHandler)
);
router.post(
  '/attendance/auto',
  requireDatabase,
  requireChromeStudentBrowser,
  requireStudentAuth,
  geofenceAttendanceLimiter,
  asyncHandler(markStudentAttendanceFromGeofenceHandler)
);
router.post(
  '/mobile/attendance/auto',
  requireDatabase,
  requireStudentAuth,
  geofenceAttendanceLimiter,
  asyncHandler(markStudentAttendanceFromGeofenceHandler)
);
router.get(
  '/summary',
  requireDatabase,
  requireChromeStudentBrowser,
  requireStudentAuth,
  asyncHandler(getStudentAttendanceSummaryHandler)
);
router.get(
  '/history',
  requireDatabase,
  requireChromeStudentBrowser,
  requireStudentAuth,
  asyncHandler(getStudentAttendanceHistoryHandler)
);
router.get(
  '/history/:sessionId',
  requireDatabase,
  requireChromeStudentBrowser,
  requireStudentAuth,
  asyncHandler(getStudentAttendanceSessionDetailHandler)
);

export default router;
