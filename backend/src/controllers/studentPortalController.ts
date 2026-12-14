import { Request, Response } from 'express';
import type { Server as SocketIOServer } from 'socket.io';
import { Types } from 'mongoose';
import { z } from 'zod';
import { env } from '../config/env';
import { AuthenticatedRequest, AuthenticatedStudentRequest } from '../middleware/auth';
import { parseRouteParam, uuidParamSchema } from '../middleware/routeParams';
import { AuditLog } from '../models/AuditLog';
import {
  AttendanceWorkflowError,
  markPresentWithAttendanceCode,
  markPresentFromGeofence,
} from '../services/attendanceSessionService';
import {
  authenticateStudentDevice,
  createStudentLoginChallenge,
  getStudentAttendanceHistory,
  getStudentAttendanceSessionDetail,
  getStudentAttendanceSummary,
  getStudentPortalProfile,
  getAdminStudent,
  listAdminStudents,
  registerStudentFromDevice,
  revokeStudentPortalRegistration,
  StudentHistoryFilters,
  StudentPortalError,
} from '../services/studentPortalService';

const STUDENT_COOKIE = 'smartattend_student';
const STUDENT_COOKIE_MAX_AGE = 12 * 60 * 60 * 1000;

function respondWithStudentPortalError(error: unknown, res: Response) {
  if (!(error instanceof StudentPortalError)) return false;
  res.status(error.statusCode).json({
    success: false,
    code: error.code,
    message: error.message,
  });
  return true;
}

function setStudentCookie(res: Response, token: string) {
  res.cookie(STUDENT_COOKIE, token, {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api/student-portal',
    maxAge: STUDENT_COOKIE_MAX_AGE,
  });
}

function clearStudentCookie(res: Response) {
  res.clearCookie(STUDENT_COOKIE, {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api/student-portal',
  });
}

export async function createStudentLoginChallengeHandler(req: Request, res: Response) {
  const input = z.object({
    enrollmentNo: z.string().trim().min(1).max(120),
    deviceId: z.string().uuid(),
  }).safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ success: false, message: 'Enter a valid enrollment number and device.' });
    return;
  }
  try {
    const challenge = await createStudentLoginChallenge(input.data.enrollmentNo, input.data.deviceId);
    res.json({ success: true, ...challenge });
  } catch (error) {
    if (respondWithStudentPortalError(error, res)) return;
    throw error;
  }
}

export async function createMobileStudentLoginChallengeHandler(req: Request, res: Response) {
  const input = z.object({
    enrollmentNo: z.string().trim().min(1).max(120),
    deviceId: z.string().uuid(),
  }).safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ success: false, message: 'Enter a valid enrollment number and device.' });
    return;
  }
  try {
    const challenge = await createStudentLoginChallenge(input.data.enrollmentNo, input.data.deviceId);
    res.json({ success: true, ...challenge });
  } catch (error) {
    if (respondWithStudentPortalError(error, res)) return;
    throw error;
  }
}

export async function studentLoginHandler(req: Request, res: Response) {
  const input = z.object({
    challengeId: z.string().uuid(),
    deviceId: z.string().uuid(),
    signature: z.string().min(80).max(256),
  }).safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ success: false, message: 'Invalid device verification request.' });
    return;
  }
  try {
    const result = await authenticateStudentDevice(
      input.data.challengeId,
      input.data.deviceId,
      input.data.signature
    );
    setStudentCookie(res, result.token);
    res.json({ success: true });
  } catch (error) {
    if (respondWithStudentPortalError(error, res)) return;
    throw error;
  }
}

export async function mobileStudentLoginHandler(req: Request, res: Response) {
  const input = z.object({
    challengeId: z.string().uuid(),
    deviceId: z.string().uuid(),
    signature: z.string().min(80).max(256),
  }).safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ success: false, message: 'Invalid device verification request.' });
    return;
  }
  try {
    const result = await authenticateStudentDevice(
      input.data.challengeId,
      input.data.deviceId,
      input.data.signature
    );
    res.json({ success: true, token: result.token });
  } catch (error) {
    if (respondWithStudentPortalError(error, res)) return;
    throw error;
  }
}

export async function registerStudentFromDeviceHandler(req: Request, res: Response) {
  const input = z.object({
    challengeId: z.string().uuid(),
    deviceId: z.string().uuid(),
    publicKey: z.string().min(100).max(1024),
    signature: z.string().min(80).max(256),
  }).safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ success: false, message: 'Invalid device registration request.' });
    return;
  }
  try {
    const result = await registerStudentFromDevice(
      input.data.challengeId,
      input.data.deviceId,
      input.data.publicKey,
      input.data.signature
    );
    setStudentCookie(res, result.token);
    res.status(201).json({ success: true });
  } catch (error) {
    if (respondWithStudentPortalError(error, res)) return;
    throw error;
  }
}

export async function registerMobileStudentFromDeviceHandler(req: Request, res: Response) {
  const input = z.object({
    challengeId: z.string().uuid(),
    deviceId: z.string().uuid(),
    publicKey: z.string().min(100).max(1024),
    signature: z.string().min(80).max(256),
  }).safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ success: false, message: 'Invalid device registration request.' });
    return;
  }
  try {
    const result = await registerStudentFromDevice(
      input.data.challengeId,
      input.data.deviceId,
      input.data.publicKey,
      input.data.signature
    );
    res.status(201).json({ success: true, token: result.token });
  } catch (error) {
    if (respondWithStudentPortalError(error, res)) return;
    throw error;
  }
}

export function studentLogoutHandler(_req: Request, res: Response) {
  clearStudentCookie(res);
  res.json({ success: true });
}

export async function getStudentProfileHandler(req: AuthenticatedStudentRequest, res: Response) {
  const studentId = req.student?.studentId;
  if (!studentId) {
    res.status(401).json({ success: false, message: 'Student authentication required.' });
    return;
  }
  try {
    res.json({ success: true, student: await getStudentPortalProfile(studentId) });
  } catch (error) {
    if (respondWithStudentPortalError(error, res)) return;
    throw error;
  }
}

export async function markStudentAttendanceWithCodeHandler(
  req: AuthenticatedStudentRequest,
  res: Response
) {
  const identity = req.student;
  if (!identity) {
    res.status(401).json({ success: false, message: 'Student authentication required.' });
    return;
  }
  const input = z.object({
    code: z.string().regex(/^\d{4}$/),
    location: z.object({
      latitude: z.number(),
      longitude: z.number(),
      accuracy: z.number(),
      timestamp: z.number(),
    }).optional(),
  }).strict().safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ success: false, message: 'Enter the four-digit attendance code.' });
    return;
  }
  try {
    const record = await markPresentWithAttendanceCode({
      attendanceCode: input.data.code,
      studentId: identity.studentId,
      deviceId: identity.deviceId,
      location: input.data.location,
    });
    const io = req.app.get('io') as SocketIOServer | undefined;
    io?.to(`session:${record.sessionId}:teachers`).emit('attendance:update', record);
    io?.to(`session:${record.sessionId}:participants`).emit('attendance:count', {
      present: record.presentCount,
    });
    io?.emit('student:attendance:updated');
    res.status(201).json({ success: true, record });
  } catch (error) {
    if (error instanceof AttendanceWorkflowError) {
      res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
        ...error.details,
      });
      return;
    }
    throw error;
  }
}

export async function markStudentAttendanceFromGeofenceHandler(
  req: AuthenticatedStudentRequest,
  res: Response
) {
  const identity = req.student;
  if (!identity) {
    res.status(401).json({ success: false, message: 'Student authentication required.' });
    return;
  }
  const input = z.object({
    location: z.object({
      latitude: z.number().finite().min(-90).max(90),
      longitude: z.number().finite().min(-180).max(180),
      accuracy: z.number().finite().min(0).max(10_000),
      timestamp: z.number().finite().positive(),
    }).strict(),
  }).strict().safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ success: false, message: 'Provide valid GPS location data.' });
    return;
  }
  try {
    const records = await markPresentFromGeofence({
      studentId: identity.studentId,
      deviceId: identity.deviceId,
      location: input.data.location,
    });
    const io = req.app.get('io') as SocketIOServer | undefined;
    for (const record of records) {
      io?.to(`session:${record.sessionId}:teachers`).emit('attendance:update', record);
      io?.to(`session:${record.sessionId}:participants`).emit('attendance:count', {
        present: record.presentCount,
      });
    }
    if (records.length > 0) io?.emit('student:attendance:updated');
    res.status(records.length > 0 ? 201 : 200).json({ success: true, records });
  } catch (error) {
    if (error instanceof AttendanceWorkflowError) {
      res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
        ...error.details,
      });
      return;
    }
    throw error;
  }
}

export async function getStudentAttendanceSummaryHandler(
  req: AuthenticatedStudentRequest,
  res: Response
) {
  const studentId = req.student?.studentId;
  if (!studentId) {
    res.status(401).json({ success: false, message: 'Student authentication required.' });
    return;
  }
  res.json({ success: true, summary: await getStudentAttendanceSummary(studentId) });
}

const historyQuerySchema = z.object({
  status: z.enum(['ALL', 'PRESENT', 'ABSENT']).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  className: z.string().trim().max(160).optional(),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
  semester: z.string().trim().max(40).optional(),
  search: z.string().trim().max(160).optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}).strict();

function localDate(value: string, endOfDay: boolean) {
  return new Date(`${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}+05:30`);
}

function validDate(value: string | undefined) {
  if (!value) return true;
  const normalized = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(normalized.getTime()) && normalized.toISOString().slice(0, 10) === value;
}

export async function getStudentAttendanceHistoryHandler(
  req: AuthenticatedStudentRequest,
  res: Response
) {
  const studentId = req.student?.studentId;
  if (!studentId) {
    res.status(401).json({ success: false, message: 'Student authentication required.' });
    return;
  }
  const parsed = historyQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: 'Invalid attendance history filters.' });
    return;
  }
  if (!validDate(parsed.data.from) || !validDate(parsed.data.to)) {
    res.status(400).json({ success: false, message: 'Enter valid filter dates.' });
    return;
  }
  const filters: StudentHistoryFilters = {
    ...parsed.data,
    from: parsed.data.from ? localDate(parsed.data.from, false) : undefined,
    to: parsed.data.to ? localDate(parsed.data.to, true) : undefined,
  };
  if (
    (filters.from && Number.isNaN(filters.from.getTime())) ||
    (filters.to && Number.isNaN(filters.to.getTime()))
  ) {
    res.status(400).json({ success: false, message: 'Enter valid filter dates.' });
    return;
  }
  if (filters.from && filters.to && filters.from > filters.to) {
    res.status(400).json({ success: false, message: 'Start date must be on or before end date.' });
    return;
  }
  res.json({
    success: true,
    ...(await getStudentAttendanceHistory(studentId, filters)),
  });
}

export async function getStudentAttendanceSessionDetailHandler(
  req: AuthenticatedStudentRequest,
  res: Response
) {
  const studentId = req.student?.studentId;
  if (!studentId) {
    res.status(401).json({ success: false, message: 'Student authentication required.' });
    return;
  }
  const sessionId = parseRouteParam(req, res, 'sessionId', uuidParamSchema, 'Invalid session.');
  if (!sessionId) return;
  try {
    const session = await getStudentAttendanceSessionDetail(studentId, sessionId);
    res.json({ success: true, session });
  } catch (error) {
    if (respondWithStudentPortalError(error, res)) return;
    throw error;
  }
}

export async function listAdminStudentsHandler(req: AuthenticatedRequest, res: Response) {
  const input = z.object({
    search: z.string().trim().max(120).optional(),
  }).strict().safeParse(req.query);
  if (!input.success) {
    res.status(400).json({ success: false, message: 'Invalid student search.' });
    return;
  }
  const students = await listAdminStudents(input.data.search);
  res.json({ success: true, students });
}

export async function getAdminStudentHandler(req: AuthenticatedRequest, res: Response) {
  const studentId = parseRouteParam(req, res, 'studentId', z.string().regex(/^[a-f\d]{24}$/i), 'Invalid student.');
  if (!studentId) return;
  const student = await getAdminStudent(studentId);
  if (!student) {
    res.status(404).json({ success: false, message: 'Student was not found.' });
    return;
  }
  res.json({ success: true, student });
}

export async function revokeStudentPortalRegistrationHandler(
  req: AuthenticatedRequest,
  res: Response
) {
  if (!req.auth) {
    res.status(401).json({ success: false, message: 'Administrator authentication required.' });
    return;
  }
  const studentId = parseRouteParam(req, res, 'studentId', z.string().regex(/^[a-f\d]{24}$/i), 'Invalid student.');
  if (!studentId) return;
  const input = z.object({
    reason: z.string().trim().max(500).optional(),
  }).strict().safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ success: false, message: 'Invalid device revocation request.' });
    return;
  }
  try {
    const registration = await revokeStudentPortalRegistration(studentId, req.auth.userId);
    await AuditLog.create({
      actorId: new Types.ObjectId(req.auth.userId),
      action: 'STUDENT_DEVICE_RESET',
      entityType: 'STUDENT_DEVICE',
      entityId: registration.studentId,
      reason: input.data.reason || 'Student portal registration deleted by administrator.',
      details: { deviceId: registration.deviceId },
    });
    res.json({ success: true });
  } catch (error) {
    if (respondWithStudentPortalError(error, res)) return;
    throw error;
  }
}