import { Router } from 'express';
import {
  createUserHandler,
  changeTeacherPasswordHandler,
  deleteTeacherHandler,
  listUsersHandler,
  updateUserStatusHandler,
} from '../controllers/userController';
import { requireAuth, requireRole } from '../middleware/auth';
import { asyncHandler } from '../middleware/asyncHandler';
import { requireTrustedOrigin } from '../middleware/requireTrustedOrigin';

const router = Router();
router.use(requireTrustedOrigin);
router.get('/', requireAuth, requireRole('SUPER_ADMIN'), asyncHandler(listUsersHandler));
router.post('/', requireAuth, requireRole('SUPER_ADMIN'), asyncHandler(createUserHandler));
router.patch(
  '/:userId/password',
  requireAuth,
  requireRole('SUPER_ADMIN'),
  asyncHandler(changeTeacherPasswordHandler)
);
router.patch(
  '/:userId/status',
  requireAuth,
  requireRole('SUPER_ADMIN'),
  asyncHandler(updateUserStatusHandler)
);
router.delete(
  '/:userId',
  requireAuth,
  requireRole('SUPER_ADMIN'),
  asyncHandler(deleteTeacherHandler)
);

export default router;
