import { Router } from 'express';
import {
  createStudentHandler,
  deleteStudentRegistrationHandler,
  getStudentHandler,
  listStudentsHandler,
  resetStudentDeviceHandler,
  revokeStudentSessionHandler,
  updateStudentStatusHandler,
  updateStudentPortalAccessHandler,
} from '../controllers/studentController';
import { asyncHandler } from '../middleware/asyncHandler';
import { requireAuth, requireRole } from '../middleware/auth';
import { requireDatabase } from '../middleware/requireDatabase';
import { requireTrustedOrigin } from '../middleware/requireTrustedOrigin';

const router = Router();
router.use(requireTrustedOrigin, requireDatabase, requireAuth, requireRole('SUPER_ADMIN'));
router.get('/', asyncHandler(listStudentsHandler));
router.post('/', asyncHandler(createStudentHandler));
router.get('/:studentId', asyncHandler(getStudentHandler));
router.patch('/:studentId/status', asyncHandler(updateStudentStatusHandler));
router.patch('/:studentId/portal-access', asyncHandler(updateStudentPortalAccessHandler));
router.post('/:studentId/revoke-session', asyncHandler(revokeStudentSessionHandler));
router.post('/:studentId/reset-device', asyncHandler(resetStudentDeviceHandler));
router.delete('/:studentId', asyncHandler(deleteStudentRegistrationHandler));

export default router;
