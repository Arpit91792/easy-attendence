import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import {
  createStudentLoginChallengeHandler,
  getStudentAttendanceHistoryHandler,
  getStudentAttendanceSessionDetailHandler,
  getStudentAttendanceSummaryHandler,
  getStudentProfileHandler,
  registerStudentDeviceHandler,
  resetStudentDeviceHandler,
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
router.post('/logout', requireChromeStudentBrowser, asyncHandler(studentLogoutHandler));

router.get(
  '/me',
  requireDatabase,
  requireChromeStudentBrowser,
  requireStudentAuth,
  asyncHandler(getStudentProfileHandler)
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

router.post(
  '/devices',
  requireDatabase,
  requireAuth,
  requireRole('SUPER_ADMIN'),
  asyncHandler(registerStudentDeviceHandler)
);
router.post(
  '/devices/reset',
  requireDatabase,
  requireAuth,
  requireRole('SUPER_ADMIN'),
  asyncHandler(resetStudentDeviceHandler)
);

export default router;
