import { Request, Response } from 'express';
import bcrypt from 'bcrypt';
import { z } from 'zod';
import { Types } from 'mongoose';
import { env } from '../config/env';
import { AuthenticatedRequest, getActiveUser } from '../middleware/auth';
import { User } from '../models/User';
import { UserSession } from '../models/UserSession';
import {
  clearAuthCookies,
  changeLocalTeacherPassword,
  changeLocalAdminPassword,
  getRefreshCookieName,
  isDatabaseConnected,
  isLocalAuthAvailable,
  login,
  revokeSession,
  rotateSession,
  setAuthCookies,
} from '../services/authService';
import { objectIdParamSchema, parseRouteParam } from '../middleware/routeParams';

const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128),
});

function publicUser(user: {
  id?: string;
  _id?: Types.ObjectId;
  name: string;
  email: string;
  role: string;
  isActive: boolean;
}) {
  const id = user.id ?? (user._id ? String(user._id) : null);
  if (!id) throw new Error('Authenticated user is missing an ID.');
  return {
    id,
    name: user.name,
    email: user.email,
    role: user.role,
    isActive: user.isActive,
  };
}

export async function loginHandler(req: Request, res: Response) {
  const input = loginSchema.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ success: false, message: 'Enter a valid email and password.' });
    return;
  }

  if (!isDatabaseConnected() && !isLocalAuthAvailable()) {
    res.status(503).json({
      success: false,
      message: 'Database is disconnected. Enable development-only local admin authentication or connect MongoDB.',
    });
    return;
  }

  const result = await login(input.data.email, input.data.password, req.get('user-agent'));
  if (!result) {
    res.status(401).json({ success: false, message: 'Email or password is incorrect.' });
    return;
  }
  if ('blocked' in result && result.blocked) {
    res.status(403).json({
      success: false,
      message: 'Your account is blocked. Please contact your HOD.',
    });
    return;
  }

  setAuthCookies(res, result);
  res.json({ success: true, user: publicUser(result.user) });
}

export async function refreshHandler(req: Request, res: Response) {
  const refreshToken = req.cookies?.[getRefreshCookieName()];
  if (!refreshToken) {
    clearAuthCookies(res);
    res.status(401).json({ success: false, message: 'Authentication session is missing.' });
    return;
  }
  if (!isDatabaseConnected() && !isLocalAuthAvailable()) {
    clearAuthCookies(res);
    res.status(503).json({ success: false, message: 'Authentication is unavailable while the database is disconnected.' });
    return;
  }

  const result = await rotateSession(refreshToken, req.get('user-agent'));
  if (!result) {
    clearAuthCookies(res);
    res.status(401).json({ success: false, message: 'Authentication session is invalid or expired.' });
    return;
  }

  setAuthCookies(res, result);
  res.json({ success: true, user: publicUser(result.user) });
}

export async function logoutHandler(req: Request, res: Response) {
  await revokeSession(req.cookies?.[getRefreshCookieName()]);
  clearAuthCookies(res);
  res.status(204).end();
}

export async function meHandler(req: AuthenticatedRequest, res: Response) {
  if (req.auth?.localAuth) {
    res.json({
      success: true,
      user: {
        id: req.auth.userId,
        name: req.auth.name,
        email: req.auth.email,
        role: req.auth.role,
        isActive: true,
      },
    });
    return;
  }
  const user = req.auth ? await getActiveUser(req.auth.userId) : null;
  if (!user) {
    res.status(isDatabaseConnected() ? 401 : 503).json({
      success: false,
      message: isDatabaseConnected()
        ? 'Account is unavailable.'
        : 'Database is disconnected. Enable development-only local admin authentication or connect MongoDB.',
    });
    return;
  }
  res.json({ success: true, user: publicUser(user) });
}

const passwordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(6).max(128),
});

export async function changePasswordHandler(req: AuthenticatedRequest, res: Response) {
  const input = passwordSchema.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({
      success: false,
      message: 'A new password must be at least 6 characters.',
    });
    return;
  }
  if (!req.auth) {
    res.status(401).json({ success: false, message: 'Authentication required.' });
    return;
  }

  if (req.auth.localAuth) {
    const changeLocalPassword = req.auth.userId === 'local-admin'
      ? changeLocalAdminPassword
      : changeLocalTeacherPassword.bind(null, req.auth.userId);
    const passwordChanged = await changeLocalPassword(
      input.data.currentPassword,
      input.data.newPassword
    );
    if (!passwordChanged) {
      res.status(400).json({ success: false, message: 'Current password is incorrect.' });
      return;
    }
    clearAuthCookies(res);
    res.json({
      success: true,
      message: 'Password changed. Sign in again to continue.',
    });
    return;
  }

  if (!isDatabaseConnected()) {
    res.status(503).json({
      success: false,
      message: 'Database is disconnected. This account cannot change its password in the current mode.',
    });
    return;
  }

  const user = await User.findById(req.auth.userId).select('+password');
  if (!user || !(await bcrypt.compare(input.data.currentPassword, user.password))) {
    res.status(400).json({ success: false, message: 'Current password is incorrect.' });
    return;
  }
  user.password = await bcrypt.hash(input.data.newPassword, env.BCRYPT_ROUNDS);
  await user.save();
  await UserSession.updateMany(
    { userId: user._id, revokedAt: null },
    { $set: { revokedAt: new Date() } }
  );
  clearAuthCookies(res);
  res.json({ success: true, message: 'Password changed. Sign in again to continue.' });
}

export async function listSessionsHandler(req: AuthenticatedRequest, res: Response) {
  if (!req.auth) {
    res.status(401).json({ success: false, message: 'Authentication required.' });
    return;
  }
  const sessions = await UserSession.find({
    userId: req.auth.userId,
    revokedAt: null,
    expiresAt: { $gt: new Date() },
  })
    .select('createdAt expiresAt userAgent')
    .sort({ createdAt: -1 })
    .lean();
  res.json({
    success: true,
    sessions: sessions.map((session) => ({
      id: String(session._id),
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
      userAgent: session.userAgent || 'Unknown device',
    })),
  });
}

export async function revokeSessionHandler(req: AuthenticatedRequest, res: Response) {
  if (!req.auth) {
    res.status(401).json({ success: false, message: 'Authentication required.' });
    return;
  }
  const sessionId = parseRouteParam(
    req,
    res,
    'sessionId',
    objectIdParamSchema,
    'Invalid session ID.'
  );
  if (!sessionId) return;
  const result = await UserSession.updateOne(
    { _id: sessionId, userId: req.auth.userId, revokedAt: null },
    { $set: { revokedAt: new Date() } }
  );
  if (result.matchedCount === 0) {
    res.status(404).json({ success: false, message: 'Active session not found.' });
    return;
  }
  res.status(204).end();
}
