import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import {
  loginHandler,
  changePasswordHandler,
  listSessionsHandler,
  logoutHandler,
  meHandler,
  refreshHandler,
  revokeSessionHandler,
} from '../controllers/authController';
import { requireAuth } from '../middleware/auth';
import { requireDatabase } from '../middleware/requireDatabase';
import { asyncHandler } from '../middleware/asyncHandler';
import { requireTrustedOrigin } from '../middleware/requireTrustedOrigin';
import { env } from '../config/env';

const router = Router();
const allowUnlimitedLocalLoginAttempts =
  env.NODE_ENV === 'development' && env.LOCAL_AUTH_ENABLED;
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skip: () => allowUnlimitedLocalLoginAttempts,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many sign-in attempts. Try again later.' },
});

router.use(requireTrustedOrigin);
router.post('/login', loginLimiter, asyncHandler(loginHandler));
router.post('/refresh', asyncHandler(refreshHandler));
router.post('/logout', asyncHandler(logoutHandler));
router.get('/me', requireAuth, asyncHandler(meHandler));
router.post('/change-password', requireAuth, asyncHandler(changePasswordHandler));
router.get('/sessions', requireDatabase, requireAuth, asyncHandler(listSessionsHandler));
router.delete('/sessions/:sessionId', requireDatabase, requireAuth, asyncHandler(revokeSessionHandler));

export default router;
