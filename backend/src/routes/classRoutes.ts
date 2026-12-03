import { Router } from 'express';
import {
  addStudentHandler,
  checkEnrollmentNumbersHandler,
  createClassHandler,
  deleteClassHandler,
  getClassHandler,
  listClassesHandler,
  removeStudentHandler,
} from '../controllers/classController';
import { requireAuth, requireRole } from '../middleware/auth';
import { requireDatabase } from '../middleware/requireDatabase';
import { asyncHandler } from '../middleware/asyncHandler';
import { requireTrustedOrigin } from '../middleware/requireTrustedOrigin';

const router = Router();
router.use(requireTrustedOrigin, requireDatabase, requireAuth);
router.get('/', asyncHandler(listClassesHandler));
router.post(
  '/students/check-enrollments',
  requireRole('SUPER_ADMIN'),
  asyncHandler(checkEnrollmentNumbersHandler)
);
router.post('/', requireRole('SUPER_ADMIN'), asyncHandler(createClassHandler));
router.get('/:classId', asyncHandler(getClassHandler));
router.post('/:classId/students', requireRole('SUPER_ADMIN'), asyncHandler(addStudentHandler));
router.delete(
  '/:classId/students/:studentId',
  requireRole('SUPER_ADMIN'),
  asyncHandler(removeStudentHandler)
);
router.delete('/:classId', requireRole('SUPER_ADMIN'), asyncHandler(deleteClassHandler));

export default router;
