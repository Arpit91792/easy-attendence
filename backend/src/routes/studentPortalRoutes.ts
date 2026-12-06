import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import {
  studentDashboardHandler,
  studentLoginHandler,
  studentLogoutHandler,
  studentMeHandler,
  studentRegistrationHandler,
} from '../controllers/studentPortalController';
import { asyncHandler } from '../middleware/asyncHandler';
import { requireDatabase } from '../middleware/requireDatabase';
import { requireStudentSession } from '../middleware/requireStudentSession';
import { requireTrustedOrigin } from '../middleware/requireTrustedOrigin';

const router = Router();
const studentAuthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many student authentication attempts. Try again later.' },
});
const authenticateStudent = asyncHandler(requireStudentSession);

router.use(requireTrustedOrigin);
router.post('/register', requireDatabase, studentAuthLimiter, asyncHandler(studentRegistrationHandler));
router.post('/login', requireDatabase, studentAuthLimiter, asyncHandler(studentLoginHandler));
router.post('/logout', requireDatabase, asyncHandler(studentLogoutHandler));
router.get('/me', requireDatabase, authenticateStudent, asyncHandler(studentMeHandler));
router.get('/dashboard', requireDatabase, authenticateStudent, asyncHandler(studentDashboardHandler));

export default router;
