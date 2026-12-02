import { Router } from 'express';
import {
  createSubjectHandler,
  listSubjectsHandler,
} from '../controllers/subjectController';
import { requireAuth, requireRole } from '../middleware/auth';
import { requireDatabase } from '../middleware/requireDatabase';
import { asyncHandler } from '../middleware/asyncHandler';
import { requireTrustedOrigin } from '../middleware/requireTrustedOrigin';

const router = Router();
router.use(requireTrustedOrigin, requireDatabase, requireAuth);
router.get('/', asyncHandler(listSubjectsHandler));
router.post('/', requireRole('SUPER_ADMIN'), asyncHandler(createSubjectHandler));

export default router;
