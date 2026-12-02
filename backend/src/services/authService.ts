import bcrypt from 'bcrypt';
import { createHash, randomUUID, timingSafeEqual } from 'crypto';
import { readFile, writeFile } from 'fs/promises';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import path from 'path';
import { z } from 'zod';
import { env } from '../config/env';
import { User, UserDocument } from '../models/User';
import { UserSession } from '../models/UserSession';

const ACCESS_COOKIE = 'smartattend_access';
const REFRESH_COOKIE = 'smartattend_refresh';
const localSessions = new Map<string, { userId: string; tokenHash: string; expiresAt: number }>();
const localPasswordHashPath = path.resolve(__dirname, '../../.local-admin-password-hash');
const localTeacherAccountsPath = path.resolve(__dirname, '../../.local-teacher-accounts.json');
const passwordHashPattern = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;
const localTeacherSchema = z.array(z.object({
  id: z.string().uuid(),
  name: z.string().min(2).max(120),
  email: z.string().email(),
  passwordHash: z.string().regex(passwordHashPattern),
  role: z.literal('TEACHER'),
  isActive: z.boolean(),
  createdAt: z.string().datetime(),
}));
type LocalTeacherAccount = z.infer<typeof localTeacherSchema>[number];
type LocalAuthUser = Pick<LocalTeacherAccount, 'id' | 'name' | 'email' | 'role'> | {
  id: 'local-admin';
  name: string;
  email: string;
  role: 'SUPER_ADMIN';
};
let localPasswordHash: Promise<string> | undefined;
let localTeacherLock = Promise.resolve();

function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function durationMilliseconds(duration: string) {
  const match = /^(\d+)([smhd])$/.exec(duration);
  if (!match) throw new Error('JWT expiration must use a supported unit: s, m, h, or d.');
  const value = Number(match[1]);
  const unitMilliseconds: Record<string, number> = {
    s: 1000,
    m: 60_000,
    h: 3_600_000,
    d: 86_400_000,
  };
  return value * unitMilliseconds[match[2]];
}

export function isDatabaseConnected() {
  return mongoose.connection.readyState === 1;
}

export function isLocalAuthAvailable() {
  return env.LOCAL_AUTH_ENABLED && env.NODE_ENV === 'development';
}

function isLocalAdminPayload(payload: jwt.JwtPayload) {
  return (
    isLocalAuthAvailable() &&
    !isDatabaseConnected() &&
    payload.localAuth === true &&
    payload.sub === 'local-admin' &&
    payload.role === 'SUPER_ADMIN' &&
    payload.email === env.LOCAL_ADMIN_EMAIL
  );
}

async function withLocalTeacherLock<T>(operation: () => Promise<T>): Promise<T> {
  const previous = localTeacherLock;
  let release: () => void = () => undefined;
  localTeacherLock = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await operation();
  } finally {
    release();
  }
}

function isMissingFile(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'ENOENT'
  );
}

async function readLocalTeacherAccounts() {
  try {
    const contents = await readFile(localTeacherAccountsPath, 'utf8');
    return localTeacherSchema.parse(JSON.parse(contents));
  } catch (error) {
    if (isMissingFile(error)) return [];
    throw error;
  }
}

async function writeLocalTeacherAccounts(accounts: LocalTeacherAccount[]) {
  await writeFile(localTeacherAccountsPath, `${JSON.stringify(accounts, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
}

function publicLocalTeacher(account: LocalTeacherAccount) {
  return {
    id: account.id,
    name: account.name,
    email: account.email,
    role: account.role,
    isActive: account.isActive,
  };
}

function issueLocalTokens(user: LocalAuthUser, sessionId: string) {
  const accessToken = jwt.sign(
    {
      role: user.role,
      localAuth: true,
      name: user.name,
      email: user.email,
    },
    env.JWT_SECRET,
    {
      subject: user.id,
      expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'],
    }
  );
  const refreshToken = jwt.sign(
    { role: user.role, localAuth: true, email: user.email },
    env.JWT_REFRESH_SECRET,
    {
      subject: user.id,
      jwtid: sessionId,
      expiresIn: env.JWT_REFRESH_EXPIRES_IN as jwt.SignOptions['expiresIn'],
    }
  );
  const refreshExpiresMs = durationMilliseconds(env.JWT_REFRESH_EXPIRES_IN);
  localSessions.set(sessionId, {
    userId: user.id,
    tokenHash: hashToken(refreshToken),
    expiresAt: Date.now() + refreshExpiresMs,
  });
  return { accessToken, refreshToken, refreshExpiresMs };
}

function safeHashMatches(storedHash: string, providedHash: string) {
  const stored = Buffer.from(storedHash, 'hex');
  const provided = Buffer.from(providedHash, 'hex');
  return stored.length === provided.length && timingSafeEqual(stored, provided);
}

function getLocalPasswordHash() {
  localPasswordHash ??= readLocalPasswordHash();
  return localPasswordHash;
}

async function readLocalPasswordHash() {
  try {
    const hash = (await readFile(localPasswordHashPath, 'utf8')).trim();
    if (!passwordHashPattern.test(hash)) {
      throw new Error('Local admin password hash file is invalid.');
    }
    return hash;
  } catch (error) {
    if (isMissingFile(error) && env.LOCAL_ADMIN_PASSWORD) {
      return bcrypt.hash(env.LOCAL_ADMIN_PASSWORD, env.BCRYPT_ROUNDS);
    }
    throw error;
  }
}

export function cookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: (env.NODE_ENV === 'production' ? 'none' : 'lax') as 'none' | 'lax',
    path: '/api',
    maxAge,
  };
}

export function clearAuthCookies(res: import('express').Response) {
  const options = {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: (env.NODE_ENV === 'production' ? 'none' : 'lax') as 'none' | 'lax',
    path: '/api',
  };
  res.clearCookie(ACCESS_COOKIE, options);
  res.clearCookie(REFRESH_COOKIE, options);
}

async function issueSession(user: UserDocument, userAgent?: string) {
  const refreshExpiresMs = durationMilliseconds(env.JWT_REFRESH_EXPIRES_IN);
  const expiresAt = new Date(Date.now() + refreshExpiresMs);
  const session = await UserSession.create({
    userId: user._id,
    tokenHash: 'pending',
    expiresAt,
    userAgent,
  });

  const accessToken = jwt.sign(
    { role: user.role },
    env.JWT_SECRET,
    { subject: String(user._id), expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'] }
  );
  const refreshToken = jwt.sign(
    { role: user.role },
    env.JWT_REFRESH_SECRET,
    {
      subject: String(user._id),
      jwtid: String(session._id),
      expiresIn: env.JWT_REFRESH_EXPIRES_IN as jwt.SignOptions['expiresIn'],
    }
  );

  session.tokenHash = hashToken(refreshToken);
  session.expiresAt = expiresAt;
  session.revokedAt = undefined;
  await session.save();

  return { accessToken, refreshToken, refreshExpiresMs };
}

export async function login(
  email: string,
  password: string,
  userAgent?: string
) {
  if (!isDatabaseConnected()) {
    if (!isLocalAuthAvailable()) return null;
    if (email.toLowerCase() === env.LOCAL_ADMIN_EMAIL.toLowerCase()) {
      if (!env.LOCAL_ADMIN_PASSWORD) return null;
      const configuredHash = await getLocalPasswordHash();
      if (!(await bcrypt.compare(password, configuredHash))) return null;
      const user = {
        id: 'local-admin' as const,
        name: env.LOCAL_ADMIN_NAME,
        email: env.LOCAL_ADMIN_EMAIL,
        role: 'SUPER_ADMIN' as const,
      };
      return {
        user: { ...user, isActive: true },
        ...issueLocalTokens(user, randomUUID()),
      };
    }

    const teacher = await withLocalTeacherLock(async () => {
      const accounts = await readLocalTeacherAccounts();
      return accounts.find(
        (account) => account.email === email.toLowerCase()
      ) || null;
    });
    if (!teacher || !(await bcrypt.compare(password, teacher.passwordHash))) return null;
    if (!teacher.isActive) return { blocked: true as const };
    const user = {
      id: teacher.id,
      name: teacher.name,
      email: teacher.email,
      role: teacher.role,
    };
    return {
      user: { ...user, isActive: true },
      ...issueLocalTokens(user, randomUUID()),
    };
  }

  const user = await User.findOne({
    email: email.toLowerCase(),
    role: { $in: ['SUPER_ADMIN', 'TEACHER'] },
  })
    .select('+password')
    .exec();
  if (!user || !(await bcrypt.compare(password, user.password))) return null;
  if (!user.isActive) {
    return user.role === 'TEACHER' ? { blocked: true as const } : null;
  }

  const tokens = await issueSession(user, userAgent);
  return { user, ...tokens };
}

export async function rotateSession(refreshToken: string, userAgent?: string) {
  let payload: jwt.JwtPayload;
  try {
    payload = jwt.verify(refreshToken, env.JWT_REFRESH_SECRET) as jwt.JwtPayload;
  } catch {
    return null;
  }
  if (typeof payload.sub !== 'string' || typeof payload.jti !== 'string') return null;

  if (payload.localAuth === true) {
    if (!isLocalAuthAvailable() || isDatabaseConnected()) return null;
    const session = localSessions.get(payload.jti);
    if (
      !session ||
      session.userId !== payload.sub ||
      session.expiresAt <= Date.now() ||
      !safeHashMatches(session.tokenHash, hashToken(refreshToken))
    ) {
      localSessions.delete(payload.jti);
      return null;
    }
    localSessions.delete(payload.jti);
    let user: LocalAuthUser;
    if (isLocalAdminPayload(payload)) {
      user = {
        id: 'local-admin',
        name: env.LOCAL_ADMIN_NAME,
        email: env.LOCAL_ADMIN_EMAIL,
        role: 'SUPER_ADMIN',
      };
    } else if (payload.role === 'TEACHER') {
      const teacher = await withLocalTeacherLock(async () => {
        const accounts = await readLocalTeacherAccounts();
        return accounts.find(
          (account) =>
            account.id === payload.sub &&
            account.email === payload.email &&
            account.isActive
        ) || null;
      });
      if (!teacher) return null;
      user = {
        id: teacher.id,
        name: teacher.name,
        email: teacher.email,
        role: teacher.role,
      };
    } else {
      return null;
    }
    return {
      user: { ...user, isActive: true },
      ...issueLocalTokens(user, randomUUID()),
    };
  }

  const session = await UserSession.findOneAndUpdate({
    _id: payload.jti,
    userId: payload.sub,
    revokedAt: null,
    expiresAt: { $gt: new Date() },
    tokenHash: hashToken(refreshToken),
  }, {
    $set: { revokedAt: new Date() },
  });
  if (!session) return null;

  const user = await User.findOne({ _id: payload.sub, isActive: true });
  if (!user || !['SUPER_ADMIN', 'TEACHER'].includes(user.role)) return null;
  const tokens = await issueSession(user, userAgent);
  return { user, ...tokens };
}

export async function changeLocalAdminPassword(
  currentPassword: string,
  newPassword: string
) {
  if (!isLocalAuthAvailable() || isDatabaseConnected()) {
    throw new Error('Local password changes are only available in no-database development mode.');
  }

  const currentHash = await getLocalPasswordHash();
  if (!(await bcrypt.compare(currentPassword, currentHash))) return false;

  const newHash = await bcrypt.hash(newPassword, env.BCRYPT_ROUNDS);
  await writeFile(localPasswordHashPath, `${newHash}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  localPasswordHash = Promise.resolve(newHash);
  localSessions.clear();
  return true;
}

export async function revokeSession(refreshToken?: string) {
  if (!refreshToken) return;
  let payload: jwt.JwtPayload;
  try {
    payload = jwt.verify(refreshToken, env.JWT_REFRESH_SECRET) as jwt.JwtPayload;
  } catch {
    return;
  }
  if (payload.localAuth === true) {
    if (typeof payload.jti === 'string') localSessions.delete(payload.jti);
    return;
  }
  if (typeof payload.jti === 'string') {
    await UserSession.updateOne(
      { _id: payload.jti, revokedAt: null },
      { $set: { revokedAt: new Date() } }
    );
  }
}

export async function createAccount(input: {
  name: string;
  email: string;
  password: string;
  role: 'TEACHER';
}) {
  const password = await bcrypt.hash(input.password, env.BCRYPT_ROUNDS);
  return User.create({
    name: input.name,
    email: input.email.toLowerCase(),
    password,
    role: input.role,
    isActive: true,
  });
}

export async function listLocalTeacherAccounts() {
  if (!isLocalAuthAvailable() || isDatabaseConnected()) {
    throw new Error('Local teacher accounts are only available in no-database development mode.');
  }
  return withLocalTeacherLock(async () =>
    (await readLocalTeacherAccounts()).slice(0, 200).map(publicLocalTeacher)
  );
}

export async function createLocalTeacherAccount(input: {
  name: string;
  email: string;
  password: string;
}) {
  if (!isLocalAuthAvailable() || isDatabaseConnected()) {
    throw new Error('Local teacher accounts are only available in no-database development mode.');
  }
  return withLocalTeacherLock(async () => {
    const accounts = await readLocalTeacherAccounts();
    const email = input.email.toLowerCase();
    if (
      email === env.LOCAL_ADMIN_EMAIL.toLowerCase() ||
      accounts.some((account) => account.email === email)
    ) {
      return null;
    }
    const account: LocalTeacherAccount = {
      id: randomUUID(),
      name: input.name,
      email,
      passwordHash: await bcrypt.hash(input.password, env.BCRYPT_ROUNDS),
      role: 'TEACHER',
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    await writeLocalTeacherAccounts([...accounts, account]);
    return publicLocalTeacher(account);
  });
}

export async function updateLocalTeacherStatus(id: string, isActive: boolean) {
  if (!isLocalAuthAvailable() || isDatabaseConnected()) {
    throw new Error('Local teacher accounts are only available in no-database development mode.');
  }
  return withLocalTeacherLock(async () => {
    const accounts = await readLocalTeacherAccounts();
    const account = accounts.find((candidate) => candidate.id === id);
    if (!account) return null;
    account.isActive = isActive;
    await writeLocalTeacherAccounts(accounts);
    if (!isActive) {
      for (const [sessionId, session] of localSessions) {
        if (session.userId === id) localSessions.delete(sessionId);
      }
    }
    return publicLocalTeacher(account);
  });
}

export async function deleteLocalTeacherAccount(id: string) {
  if (!isLocalAuthAvailable() || isDatabaseConnected()) {
    throw new Error('Local teacher accounts are only available in no-database development mode.');
  }
  return withLocalTeacherLock(async () => {
    const accounts = await readLocalTeacherAccounts();
    const remainingAccounts = accounts.filter((account) => account.id !== id);
    if (remainingAccounts.length === accounts.length) return false;
    await writeLocalTeacherAccounts(remainingAccounts);
    for (const [sessionId, session] of localSessions) {
      if (session.userId === id) localSessions.delete(sessionId);
    }
    return true;
  });
}

export async function setLocalTeacherPassword(id: string, newPassword: string) {
  if (!isLocalAuthAvailable() || isDatabaseConnected()) {
    throw new Error('Local teacher accounts are only available in no-database development mode.');
  }
  return withLocalTeacherLock(async () => {
    const accounts = await readLocalTeacherAccounts();
    const account = accounts.find((candidate) => candidate.id === id);
    if (!account) return false;
    account.passwordHash = await bcrypt.hash(newPassword, env.BCRYPT_ROUNDS);
    await writeLocalTeacherAccounts(accounts);
    for (const [sessionId, session] of localSessions) {
      if (session.userId === id) localSessions.delete(sessionId);
    }
    return true;
  });
}

export async function findLocalTeacherById(id: string) {
  if (!isLocalAuthAvailable() || isDatabaseConnected()) return null;
  return withLocalTeacherLock(async () => {
    const accounts = await readLocalTeacherAccounts();
    return accounts.find((account) => account.id === id && account.isActive) || null;
  });
}

export async function changeLocalTeacherPassword(
  id: string,
  currentPassword: string,
  newPassword: string
) {
  if (!isLocalAuthAvailable() || isDatabaseConnected()) {
    throw new Error('Local password changes are only available in no-database development mode.');
  }
  return withLocalTeacherLock(async () => {
    const accounts = await readLocalTeacherAccounts();
    const account = accounts.find((candidate) => candidate.id === id && candidate.isActive);
    if (!account || !(await bcrypt.compare(currentPassword, account.passwordHash))) {
      return false;
    }
    account.passwordHash = await bcrypt.hash(newPassword, env.BCRYPT_ROUNDS);
    await writeLocalTeacherAccounts(accounts);
    for (const [sessionId, session] of localSessions) {
      if (session.userId === id) localSessions.delete(sessionId);
    }
    return true;
  });
}

export function setAuthCookies(
  res: import('express').Response,
  tokens: { accessToken: string; refreshToken: string; refreshExpiresMs: number }
) {
  res.cookie(ACCESS_COOKIE, tokens.accessToken, {
    ...cookieOptions(durationMilliseconds(env.JWT_EXPIRES_IN)),
  });
  res.cookie(REFRESH_COOKIE, tokens.refreshToken, cookieOptions(tokens.refreshExpiresMs));
}

export function getRefreshCookieName() {
  return REFRESH_COOKIE;
}
