import type { NextFunction, Request, RequestHandler, Response } from 'express';
import jwt, { JwtPayload } from 'jsonwebtoken';
import { env } from '../config/env';
import { User, UserRole } from '../models/User';
import { asyncHandler } from './asyncHandler';
import { authenticateStudentToken, StudentPortalIdentity } from '../services/studentPortalService';
import {
  findLocalTeacherById,
  isDatabaseConnected,
  isLocalAuthAvailable,
} from '../services/authService';

export interface AuthenticatedUser {
  userId: string;
  role: UserRole;
  name?: string;
  email?: string;
  localAuth?: boolean;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthenticatedUser;
      student?: StudentPortalIdentity;
    }
  }
}

export interface AuthenticatedRequest extends Request {
  auth?: AuthenticatedUser;
}

export interface AuthenticatedStudentRequest extends Request {
  student?: StudentPortalIdentity;
}

const LOGIN_ROLES: UserRole[] = ['SUPER_ADMIN', 'TEACHER'];

export const requireAuth: RequestHandler = asyncHandler(async (req, res, next) => {
  const bearer = req.header('authorization');
  const token =
    req.cookies?.smartattend_access ||
    (bearer?.startsWith('Bearer ') ? bearer.slice(7) : undefined);

  if (!token) {
    res.status(401).json({ success: false, message: 'Authentication required.' });
    return;
  }

  let payload: JwtPayload;
  try {
    payload = jwt.verify(token, env.JWT_SECRET) as JwtPayload;
  } catch {
    res.status(401).json({ success: false, message: 'Invalid or expired access token.' });
    return;
  }

  if (typeof payload.sub !== 'string') {
    res.status(401).json({ success: false, message: 'Invalid access token.' });
    return;
  }
  if (payload.localAuth === true) {
    if (!isLocalAuthAvailable() || isDatabaseConnected()) {
      res.status(401).json({ success: false, message: 'Local authentication is unavailable.' });
      return;
    }

    if (
      payload.sub === 'local-admin' &&
      payload.role === 'SUPER_ADMIN' &&
      payload.email === env.LOCAL_ADMIN_EMAIL
    ) {
      req.auth = {
        userId: 'local-admin',
        role: 'SUPER_ADMIN',
        name: env.LOCAL_ADMIN_NAME,
        email: env.LOCAL_ADMIN_EMAIL,
        localAuth: true,
      };
      next();
      return;
    }

    if (payload.role === 'TEACHER') {
      const teacher = await findLocalTeacherById(payload.sub);
      if (
        teacher &&
        payload.email === teacher.email &&
        payload.name === teacher.name
      ) {
        req.auth = {
          userId: teacher.id,
          role: 'TEACHER',
          name: teacher.name,
          email: teacher.email,
          localAuth: true,
        };
        next();
        return;
      }
    }

    res.status(401).json({ success: false, message: 'Account is unavailable.' });
    return;
  }

  if (!isDatabaseConnected()) {
    res.status(503).json({
      success: false,
      message: 'Authentication services are unavailable until the database is connected.',
    });
    return;
  }

  const user = await User.findOne({
    _id: payload.sub,
    isActive: true,
    role: { $in: LOGIN_ROLES },
  }).select('role name email');
  if (!user) {
    res.status(401).json({ success: false, message: 'Account is unavailable.' });
    return;
  }

  req.auth = {
    userId: String(user._id),
    role: user.role,
    name: user.name,
    email: user.email,
  };
  next();
});

export const requireStudentAuth: RequestHandler = asyncHandler(async (req, res, next) => {
  const authorization = req.header('authorization');
  const token =
    req.cookies?.smartattend_student ||
    (authorization?.startsWith('Bearer ') ? authorization.slice(7) : undefined);
  if (!token) {
    res.status(401).json({ success: false, message: 'Student authentication required.' });
    return;
  }
  const student = await authenticateStudentToken(token);
  if (!student) {
    res.status(401).json({ success: false, message: 'Student session is invalid or expired.' });
    return;
  }
  req.student = student;
  next();
});

export function requireRole(...roles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const auth = req.auth;
    if (!auth || !roles.includes(auth.role)) {
      res.status(403).json({ success: false, message: 'You do not have access to this resource.' });
      return;
    }
    next();
  };
}

export async function getActiveUser(userId: string) {
  return User.findOne({ _id: userId, isActive: true }).select(
    'name email role isActive'
  );
}
