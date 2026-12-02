import { Request, Response } from 'express';
import bcrypt from 'bcrypt';
import { Types } from 'mongoose';
import { z } from 'zod';
import { env } from '../config/env';
import { AuthenticatedRequest } from '../middleware/auth';
import { User } from '../models/User';
import { UserSession } from '../models/UserSession';
import {
  createAccount,
  createLocalTeacherAccount,
  deleteLocalTeacherAccount,
  isDatabaseConnected,
  isLocalAuthAvailable,
  listLocalTeacherAccounts,
  setLocalTeacherPassword,
  updateLocalTeacherStatus,
} from '../services/authService';

const createUserSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
  password: z.string().min(6).max(128),
  role: z.literal('TEACHER'),
});

export async function createUserHandler(req: Request, res: Response) {
  const input = createUserSchema.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({
      success: false,
      message: 'Provide a name, valid email, password (at least 6 characters), and account role.',
      errors: input.error.flatten().fieldErrors,
    });
    return;
  }

  if (!isDatabaseConnected()) {
    if (!isLocalAuthAvailable()) {
      res.status(503).json({
        success: false,
        message: 'Teacher accounts are unavailable while the database is disconnected.',
      });
      return;
    }
    const user = await createLocalTeacherAccount(input.data);
    if (!user) {
      res.status(409).json({ success: false, message: 'An account with this email already exists.' });
      return;
    }
    res.status(201).json({ success: true, user });
    return;
  }

  try {
    const user = await createAccount(input.data);
    res.status(201).json({
      success: true,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        isActive: user.isActive,
      },
    });
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 11000
    ) {
      res.status(409).json({ success: false, message: 'An account with this email already exists.' });
      return;
    }
    throw error;
  }
}

export async function listUsersHandler(req: Request, res: Response) {
  const query = z.object({
    role: z.literal('TEACHER').optional(),
  }).safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ success: false, message: 'Invalid account filter.' });
    return;
  }

  if (!isDatabaseConnected()) {
    if (!isLocalAuthAvailable()) {
      res.status(503).json({
        success: false,
        message: 'Teacher accounts are unavailable while the database is disconnected.',
      });
      return;
    }
    res.json({ success: true, users: await listLocalTeacherAccounts() });
    return;
  }

  const users = await User.find(
    query.data.role ? { role: query.data.role } : { role: 'TEACHER' }
  )
    .select('name email role isActive createdAt')
    .sort({ createdAt: -1 })
    .limit(200)
    .lean();
  res.json({
    success: true,
    users: users.map((user) => ({
      id: String(user._id),
      name: user.name,
      email: user.email,
      role: user.role,
      isActive: user.isActive,
      createdAt: user.createdAt,
    })),
  });
}

const statusSchema = z.object({ isActive: z.boolean() });
const changeTeacherPasswordSchema = z.object({
  newPassword: z.string().min(6).max(128),
});

export async function changeTeacherPasswordHandler(req: Request, res: Response) {
  const input = changeTeacherPasswordSchema.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({
      success: false,
      message: 'A new teacher password must be between 6 and 128 characters.',
    });
    return;
  }

  if (!isDatabaseConnected()) {
    if (!isLocalAuthAvailable()) {
      res.status(503).json({
        success: false,
        message: 'Teacher accounts are unavailable while the database is disconnected.',
      });
      return;
    }
    if (!z.string().uuid().safeParse(req.params.userId).success) {
      res.status(400).json({ success: false, message: 'Invalid account ID.' });
      return;
    }
    const updated = await setLocalTeacherPassword(req.params.userId, input.data.newPassword);
    if (!updated) {
      res.status(404).json({ success: false, message: 'Teacher account not found.' });
      return;
    }
    res.json({ success: true, message: 'Teacher password changed.' });
    return;
  }

  if (!Types.ObjectId.isValid(req.params.userId)) {
    res.status(400).json({ success: false, message: 'Invalid account ID.' });
    return;
  }
  const user = await User.findOne({ _id: req.params.userId, role: 'TEACHER' });
  if (!user) {
    res.status(404).json({ success: false, message: 'Teacher account not found.' });
    return;
  }
  user.password = await bcrypt.hash(input.data.newPassword, env.BCRYPT_ROUNDS);
  await user.save();
  await UserSession.updateMany(
    { userId: user._id, revokedAt: null },
    { $set: { revokedAt: new Date() } }
  );
  res.json({ success: true, message: 'Teacher password changed.' });
}

export async function updateUserStatusHandler(
  req: AuthenticatedRequest,
  res: Response
) {
  const input = statusSchema.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ success: false, message: 'Provide a valid account status.' });
    return;
  }

  if (!isDatabaseConnected()) {
    if (!isLocalAuthAvailable()) {
      res.status(503).json({
        success: false,
        message: 'Teacher accounts are unavailable while the database is disconnected.',
      });
      return;
    }
    if (!z.string().uuid().safeParse(req.params.userId).success) {
      res.status(400).json({ success: false, message: 'Invalid account ID.' });
      return;
    }
    const user = await updateLocalTeacherStatus(req.params.userId, input.data.isActive);
    if (!user) {
      res.status(404).json({ success: false, message: 'Teacher account not found.' });
      return;
    }
    res.json({ success: true, user });
    return;
  }

  if (!Types.ObjectId.isValid(req.params.userId)) {
    res.status(400).json({ success: false, message: 'Invalid account ID.' });
    return;
  }

  const user = await User.findOneAndUpdate(
    { _id: req.params.userId, role: 'TEACHER' },
    { $set: { isActive: input.data.isActive } },
    { new: true, runValidators: true }
  );
  if (!user) {
    res.status(404).json({ success: false, message: 'Teacher account not found.' });
    return;
  }
  if (!input.data.isActive) {
    await UserSession.updateMany(
      { userId: user._id, revokedAt: null },
      { $set: { revokedAt: new Date() } }
    );
  }
  res.json({
    success: true,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      isActive: user.isActive,
    },
  });
}

export async function deleteTeacherHandler(req: Request, res: Response) {
  if (!isDatabaseConnected()) {
    if (!isLocalAuthAvailable()) {
      res.status(503).json({
        success: false,
        message: 'Teacher accounts are unavailable while the database is disconnected.',
      });
      return;
    }
    if (!z.string().uuid().safeParse(req.params.userId).success) {
      res.status(400).json({ success: false, message: 'Invalid account ID.' });
      return;
    }
    const deleted = await deleteLocalTeacherAccount(req.params.userId);
    if (!deleted) {
      res.status(404).json({ success: false, message: 'Teacher account not found.' });
      return;
    }
    res.json({ success: true, message: 'Teacher account deleted.' });
    return;
  }

  if (!Types.ObjectId.isValid(req.params.userId)) {
    res.status(400).json({ success: false, message: 'Invalid account ID.' });
    return;
  }
  const user = await User.findOne({
    _id: req.params.userId,
    role: 'TEACHER',
  });
  if (!user) {
    res.status(404).json({ success: false, message: 'Teacher account not found.' });
    return;
  }
  await UserSession.deleteMany({ userId: user._id });
  await user.deleteOne();
  res.json({ success: true, message: 'Teacher account deleted.' });
}
