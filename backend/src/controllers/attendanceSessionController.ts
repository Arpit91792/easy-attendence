import { Request, Response } from 'express';
import type { Server as SocketIOServer } from 'socket.io';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { z } from 'zod';
import { AuthenticatedRequest } from '../middleware/auth';
import {
  objectIdParamSchema,
  parseRouteParam,
  uuidParamSchema,
} from '../middleware/routeParams';
import {
  AttendanceWorkflowError,
  createAttendanceSession,
  deleteTeacherAttendanceSession,
  endAttendanceSession,
  getActiveSessionsForTeacher,
  getAttendanceQrCodes,
  getBroadcasterConfig,
  getAttendanceSessionReport,
  getAdminStudentAttendanceSummary,
  getPublicSession,
  getTeacherAttendanceSession,
  listAdminAttendanceHistory,
  listTeacherAttendanceHistory,
  markPresentWithBluetooth,
  markPresentWithLink,
  saveAttendanceSession,
  setBroadcasterStatus,
  updateTeacherAttendanceRecord,
  verifyStudentForSession,
  verifyStudentLocation,
} from '../services/attendanceSessionService';
import {
  ATTENDANCE_DEVICE_COOKIE,
  ATTENDANCE_DEVICE_COOKIE_MAX_AGE,
  hashAttendanceDeviceId,
  resolveAttendanceDeviceIdentity,
} from '../services/attendanceDeviceIdentity';
import { env } from '../config/env';

function trustedAttendanceDeviceId(
  req: Request,
  res: Response,
  sessionId: string,
  deviceId: string | undefined,
  initialize: boolean
) {
  const identity = resolveAttendanceDeviceIdentity(
    deviceId,
    req.cookies?.[ATTENDANCE_DEVICE_COOKIE],
    initialize
  );
  if (!identity.success) {
    console.info('[AttendanceDevice]', {
      sessionId,
      ...(deviceId ? { deviceHash: hashAttendanceDeviceId(deviceId) } : {}),
      existingRecord: 'not_checked',
      decision: identity.reason.toLowerCase(),
    });
    throw new AttendanceWorkflowError(
      'This browser attendance identity could not be verified. Reopen the link in the same browser profile.',
      409,
      identity.reason
    );
  }

  function authenticatedEnrollmentNumber(
    req: Request,
    res: Response
  ): string | null {
    if (!req.studentAuth) {
      res.status(401).json({ success: false, message: 'Student authentication required.' });
      return null;
    }
    return req.studentAuth.enrollmentNo;
  }
  if (identity.cookieValue) {
    res.cookie(ATTENDANCE_DEVICE_COOKIE, identity.cookieValue, {
      httpOnly: true,
      secure: env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/api/attendance',
      maxAge: ATTENDANCE_DEVICE_COOKIE_MAX_AGE,
      // Keep this host-only: Vercel proxies API calls on the frontend origin.
    });
  }
  if (identity.cookieValue) {
    console.info('[AttendanceDevice]', {
      sessionId,
      deviceHash: hashAttendanceDeviceId(identity.deviceId),
      existingRecord: 'not_checked',
      decision: 'browser_identity_bound',
    });
  }
  return identity.deviceId;
}

function respondWithWorkflowError(error: unknown, res: Response) {
  if (!(error instanceof AttendanceWorkflowError)) return false;
  res.status(error.statusCode).json({
    success: false,
    code: error.code,
    message: error.message,
    ...(['STUDENT_ALREADY_MARKED', 'DEVICE_ALREADY_USED'].includes(error.code)
      ? { already_marked: true }
      : {}),
    ...error.details,
  });
  return true;
}

function authenticatedTeacher(req: AuthenticatedRequest, res: Response) {
  if (!req.auth || req.auth.role !== 'TEACHER') {
    res.status(403).json({ success: false, message: 'Teacher access is required.' });
    return null;
  }
  return req.auth;
}

function parseSessionId(req: Request, res: Response) {
  return parseRouteParam(
    req,
    res,
    'sessionId',
    uuidParamSchema,
    'Invalid attendance session ID.'
  );
}

export async function createAttendanceSessionHandler(
  req: AuthenticatedRequest,
  res: Response
) {
  const input = z.object({
    classId: z.string().regex(/^[a-f\d]{24}$/i),
    subjectId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
    lectureNumber: z.number().int().min(1).max(30),
    durationMinutes: z.number().int().min(1).max(120),
  }).safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ success: false, message: 'Provide valid class, lecture, and duration details.' });
    return;
  }
  const teacher = authenticatedTeacher(req, res);
  if (!teacher) return;
  try {
    res.status(201).json({
      success: true,
      session: await createAttendanceSession(input.data, teacher.userId),
    });
  } catch (error) {
    if (respondWithWorkflowError(error, res)) return;
    throw error;
  }
}

export async function listTeacherSessionsHandler(
  req: AuthenticatedRequest,
  res: Response
) {
  const teacher = authenticatedTeacher(req, res);
  if (!teacher) return;
  res.json({
    success: true,
    sessions: await getActiveSessionsForTeacher(teacher.userId),
  });
}

export async function getAttendanceQrCodesHandler(
  req: AuthenticatedRequest,
  res: Response
) {
  const teacher = authenticatedTeacher(req, res);
  if (!teacher) return;
  const sessionId = parseSessionId(req, res);
  if (!sessionId) return;
  try {
    res.setHeader('Cache-Control', 'no-store, private');
    res.json({
      success: true,
      ...(await getAttendanceQrCodes(sessionId, teacher.userId)),
    });
  } catch (error) {
    if (respondWithWorkflowError(error, res)) return;
    throw error;
  }
}

export async function listTeacherAttendanceHistoryHandler(
  req: AuthenticatedRequest,
  res: Response
) {
  const teacher = authenticatedTeacher(req, res);
  if (!teacher) return;
  const input = z.object({
    classId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
    subjectId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  }).safeParse(req.query);
  if (!input.success) {
    res.status(400).json({ success: false, message: 'Attendance history filters are invalid.' });
    return;
  }
  const from = input.data.from ? new Date(`${input.data.from}T00:00:00.000Z`) : undefined;
  const to = input.data.to ? new Date(`${input.data.to}T23:59:59.999Z`) : undefined;
  if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime())) || (from && to && from > to)) {
    res.status(400).json({ success: false, message: 'Select a valid attendance date range.' });
    return;
  }
  res.json({
    success: true,
    sessions: await listTeacherAttendanceHistory(teacher.userId, {
      classId: input.data.classId,
      subjectId: input.data.subjectId,
      from,
      to,
      limit: input.data.limit,
    }),
  });
}

export async function listAdminAttendanceHistoryHandler(
  req: AuthenticatedRequest,
  res: Response
) {
  if (!req.auth || req.auth.role !== 'SUPER_ADMIN') {
    res.status(403).json({ success: false, message: 'Administrator access is required.' });
    return;
  }
  const input = z.object({
    branch: z.string().trim().min(1).max(120).optional(),
    semester: z.string().trim().min(1).max(40).optional(),
    section: z.string().trim().min(1).max(40).optional(),
  }).safeParse(req.query);
  if (!input.success) {
    res.status(400).json({ success: false, message: 'Attendance filters are invalid.' });
    return;
  }
  res.json({
    success: true,
    sessions: await listAdminAttendanceHistory(input.data),
  });
}

export async function getAdminStudentAttendanceSummaryHandler(
  req: AuthenticatedRequest,
  res: Response
) {
  if (!req.auth || req.auth.role !== 'SUPER_ADMIN') {
    res.status(403).json({ success: false, message: 'Administrator access is required.' });
    return;
  }
  const input = z.object({
    branch: z.string().trim().min(1).max(120),
    semester: z.string().trim().min(1).max(40),
    section: z.string().trim().min(1).max(40).optional(),
    enrollmentNo: z.string().trim().max(120).optional(),
  }).safeParse(req.query);
  if (!input.success) {
    res.status(400).json({ success: false, message: 'Choose a valid branch and semester.' });
    return;
  }
  res.json({
    success: true,
    ...(await getAdminStudentAttendanceSummary(input.data)),
  });
}

export async function downloadAdminStudentAttendanceSummaryHandler(
  req: AuthenticatedRequest,
  res: Response
) {
  if (!req.auth || req.auth.role !== 'SUPER_ADMIN') {
    res.status(403).json({ success: false, message: 'Administrator access is required.' });
    return;
  }
  const input = z.object({
    branch: z.string().trim().min(1).max(120),
    semester: z.string().trim().min(1).max(40),
    section: z.string().trim().min(1).max(40).optional(),
    enrollmentNo: z.string().trim().max(120).optional(),
  }).safeParse(req.query);
  if (!input.success) {
    res.status(400).json({ success: false, message: 'Choose a valid branch and semester.' });
    return;
  }

  const report = await getAdminStudentAttendanceSummary(input.data);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Student Attendance');
  sheet.addRows([
    ['Branch', input.data.branch, 'Semester', input.data.semester, 'Section', input.data.section || 'All'],
    [],
    [
      'Enrollment Number',
      'Student Name',
      'Branch',
      'Semester',
      'Section',
      'Present Sessions',
      'Total Sessions',
      'Attendance Percentage',
    ],
    ...report.students.map((student) => [
      student.enrollmentNo,
      student.name,
      student.branch,
      student.semester,
      student.section,
      student.attendedSessions,
      student.totalSessions,
      student.attendancePercentage === null ? 'No sessions' : `${student.attendancePercentage}%`,
    ]),
  ]);
  sheet.getRow(1).font = { bold: true };
  sheet.getRow(3).font = { bold: true };
  sheet.columns = [
    { width: 24 },
    { width: 28 },
    { width: 18 },
    { width: 14 },
    { width: 12 },
    { width: 18 },
    { width: 16 },
    { width: 24 },
  ];
  const buffer = await workbook.xlsx.writeBuffer();
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="student-attendance.xlsx"');
  res.send(Buffer.from(buffer));
}

export async function updateTeacherAttendanceRecordHandler(
  req: AuthenticatedRequest,
  res: Response
) {
  const teacher = authenticatedTeacher(req, res);
  if (!teacher) return;
  const sessionId = parseSessionId(req, res);
  if (!sessionId) return;
  const studentId = parseRouteParam(
    req,
    res,
    'studentId',
    objectIdParamSchema,
    'Invalid student ID.'
  );
  if (!studentId) return;
  const input = z.object({
    studentId: objectIdParamSchema,
    status: z.enum(['PRESENT', 'ABSENT']),
  }).safeParse({ ...req.body, studentId });
  if (!input.success) {
    res.status(400).json({ success: false, message: 'Provide a valid student and attendance status.' });
    return;
  }
  try {
    res.json({
      success: true,
      report: await updateTeacherAttendanceRecord(
        sessionId,
        input.data.studentId,
        teacher.userId,
        input.data.status
      ),
    });
  } catch (error) {
    if (respondWithWorkflowError(error, res)) return;
    throw error;
  }
}

export async function deleteTeacherAttendanceSessionHandler(
  req: AuthenticatedRequest,
  res: Response
) {
  const teacher = authenticatedTeacher(req, res);
  if (!teacher) return;
  const sessionId = parseSessionId(req, res);
  if (!sessionId) return;
  try {
    await deleteTeacherAttendanceSession(sessionId, teacher.userId);
    res.json({ success: true });
  } catch (error) {
    if (respondWithWorkflowError(error, res)) return;
    throw error;
  }
}

export async function getBroadcasterConfigHandler(
  req: AuthenticatedRequest,
  res: Response
) {
  const teacher = authenticatedTeacher(req, res);
  if (!teacher) return;
  const sessionId = parseSessionId(req, res);
  if (!sessionId) return;
  try {
    res.json({
      success: true,
      ...(await getBroadcasterConfig(sessionId, teacher.userId)),
    });
  } catch (error) {
    if (respondWithWorkflowError(error, res)) return;
    throw error;
  }
}

export async function getTeacherAttendanceSessionHandler(
  req: AuthenticatedRequest,
  res: Response
) {
  const teacher = authenticatedTeacher(req, res);
  if (!teacher) return;
  const sessionId = parseSessionId(req, res);
  if (!sessionId) return;
  try {
    res.json({
      success: true,
      ...(await getTeacherAttendanceSession(sessionId, teacher.userId)),
    });
  } catch (error) {
    if (respondWithWorkflowError(error, res)) return;
    throw error;
  }
}

export async function setBroadcasterStatusHandler(
  req: AuthenticatedRequest,
  res: Response
) {
  const input = z.object({
    status: z.enum(['broadcasting', 'stopped', 'unavailable']),
  }).safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ success: false, message: 'Provide a valid broadcaster status.' });
    return;
  }
  const teacher = authenticatedTeacher(req, res);
  if (!teacher) return;
  const sessionId = parseSessionId(req, res);
  if (!sessionId) return;
  try {
    const status = input.data.status.toUpperCase() as 'BROADCASTING' | 'STOPPED' | 'UNAVAILABLE';
    const result = await setBroadcasterStatus(
      sessionId,
      teacher.userId,
      status
    );
    res.json({ success: true, ...result });
  } catch (error) {
    if (respondWithWorkflowError(error, res)) return;
    throw error;
  }
}

export async function getPublicAttendanceSessionHandler(req: Request, res: Response) {
  const sessionId = parseSessionId(req, res);
  if (!sessionId) return;
  const token = z.string().min(32).max(256).safeParse(req.query.token);
  const qrCode = z.string().min(45).max(64).safeParse(req.query.code);
  const deviceId = z.string().uuid().optional().safeParse(req.query.deviceId);
  const initializeIdentity = z.literal('true').optional().safeParse(req.query.initializeIdentity);
  if (!token.success || !qrCode.success) {
    res.status(400).json({ success: false, message: 'Scan the current attendance QR code.' });
    return;
  }
  if (!deviceId.success || !initializeIdentity.success) {
    res.status(400).json({
      success: false,
      code: 'DEVICE_IDENTITY_REQUIRED',
      message: 'Attendance browser identity is invalid.',
    });
    return;
  }
  try {
    res.setHeader('Cache-Control', 'no-store, private');
    const trustedDeviceId = trustedAttendanceDeviceId(
      req,
      res,
      sessionId,
      deviceId.data,
      initializeIdentity.data === 'true'
    );
    const session = await getPublicSession(
      sessionId,
      token.data,
      qrCode.data,
      trustedDeviceId
    );
    const {
      checkinProof,
      alreadyMarked,
      already_marked,
      deviceAlreadyUsed,
      attendance,
      ...publicSession
    } = session;
    res.json({
      success: true,
      deviceId: trustedDeviceId,
      session: publicSession,
      checkinProof,
      alreadyMarked,
      already_marked,
      deviceAlreadyUsed,
      attendance,
    });
  } catch (error) {
    if (respondWithWorkflowError(error, res)) return;
    throw error;
  }
}

export async function verifyStudentEnrollmentHandler(req: Request, res: Response) {
  const sessionId = parseSessionId(req, res);
  if (!sessionId) return;
  const input = z.object({
    token: z.string().min(32).max(256),
    checkinProof: z.string().min(45).max(128),
    enrollmentNo: z.string().trim().min(1).max(120),
    deviceId: z.string().uuid(),
  }).safeParse(req.body);
  if (!input.success) {
    const identityIssue = input.error.issues.some((issue) => issue.path[0] === 'deviceId');
    if (identityIssue) {
      res.status(400).json({
        success: false,
        code: 'DEVICE_IDENTITY_REQUIRED',
        message: 'Attendance browser identity is required.',
      });
    } else {
      res.status(400).json({ success: false, message: 'Enter a valid enrollment number.' });
    }
    return;
  }
  const authenticatedEnrollmentNo = authenticatedEnrollmentNumber(req, res);
  if (!authenticatedEnrollmentNo) return;
  try {
    const trustedDeviceId = trustedAttendanceDeviceId(req, res, sessionId, input.data.deviceId, false);
    const result = await verifyStudentForSession(
      sessionId,
      input.data.token,
      input.data.checkinProof,
      authenticatedEnrollmentNo,
      trustedDeviceId
    );
    res.json({
      success: true,
      student: result,
    });
  } catch (error) {
    if (respondWithWorkflowError(error, res)) return;
    throw error;
  }
}

export async function verifyStudentLocationHandler(req: Request, res: Response) {
  const sessionId = parseSessionId(req, res);
  if (!sessionId) return;
  const input = z.object({
    token: z.string().min(32).max(256),
    checkinProof: z.string().min(45).max(128),
    enrollmentNo: z.string().trim().min(1).max(120),
    deviceId: z.string().uuid(),
    location: z.object({
      latitude: z.number(),
      longitude: z.number(),
      accuracy: z.number(),
      timestamp: z.number(),
    }),
  }).safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ success: false, message: 'Provide valid GPS location data.' });
    return;
  }
  const authenticatedEnrollmentNo = authenticatedEnrollmentNumber(req, res);
  if (!authenticatedEnrollmentNo) return;
  try {
    const trustedDeviceId = trustedAttendanceDeviceId(req, res, sessionId, input.data.deviceId, false);
    const verification = await verifyStudentLocation({
      sessionId,
      publicToken: input.data.token,
      checkinProof: input.data.checkinProof,
      enrollmentNo: authenticatedEnrollmentNo,
      deviceId: trustedDeviceId,
      location: input.data.location,
    });
    res.json({
      success: true,
      eligible: true,
      distanceInMeters: verification.distanceInMeters,
      accuracyInMeters: verification.accuracyInMeters,
    });
  } catch (error) {
    if (respondWithWorkflowError(error, res)) return;
    throw error;
  }
}

export async function markPresentWithBluetoothHandler(req: Request, res: Response) {
  const sessionId = parseSessionId(req, res);
  if (!sessionId) return;
  const input = z.object({
    token: z.string().min(32).max(256),
    enrollmentNo: z.string().trim().min(1).max(120),
    deviceId: z.string().uuid(),
    blePayloadBase64: z.string().min(8).max(128),
    rssi: z.number().int().min(-127).max(20),
    location: z.object({
      latitude: z.number(),
      longitude: z.number(),
      accuracy: z.number(),
      timestamp: z.number(),
    }).optional(),
  }).safeParse(req.body);
  if (!input.success) {
    const identityIssue = input.error.issues.some((issue) => issue.path[0] === 'deviceId');
    res.status(400).json({
      success: false,
      ...(identityIssue ? { code: 'DEVICE_IDENTITY_REQUIRED' } : {}),
      message: identityIssue
        ? 'Attendance browser identity is required.'
        : 'Bluetooth attendance verification data is invalid.',
    });
    return;
  }
  const authenticatedEnrollmentNo = authenticatedEnrollmentNumber(req, res);
  if (!authenticatedEnrollmentNo) return;
  try {
    const trustedDeviceId = trustedAttendanceDeviceId(req, res, sessionId, input.data.deviceId, false);
    const record = await markPresentWithBluetooth({
      sessionId,
      publicToken: input.data.token,
      enrollmentNo: authenticatedEnrollmentNo,
      deviceId: trustedDeviceId,
      blePayloadBase64: input.data.blePayloadBase64,
      rssi: input.data.rssi,
      location: input.data.location,
    });
    const io = req.app.get('io') as SocketIOServer | undefined;
    io?.to(`session:${sessionId}:teachers`).emit('attendance:update', record);
    io?.to(`session:${sessionId}:participants`).emit('attendance:count', {
      present: record.presentCount,
    });
    res.status(201).json({ success: true, record });
  } catch (error) {
    if (respondWithWorkflowError(error, res)) return;
    throw error;
  }
}

export async function markPresentWithLinkHandler(req: Request, res: Response) {
  const sessionId = parseSessionId(req, res);
  if (!sessionId) return;
  const input = z.object({
    token: z.string().min(32).max(256),
    checkinProof: z.string().min(45).max(128),
    enrollmentNo: z.string().trim().min(1).max(120),
    deviceId: z.string().uuid(),
    location: z.object({
      latitude: z.number(),
      longitude: z.number(),
      accuracy: z.number(),
      timestamp: z.number(),
    }).optional(),
  }).safeParse(req.body);
  if (!input.success) {
    const identityIssue = input.error.issues.some((issue) => issue.path[0] === 'deviceId');
    res.status(400).json({
      success: false,
      ...(identityIssue ? { code: 'DEVICE_IDENTITY_REQUIRED' } : {}),
      message: identityIssue
        ? 'Attendance browser identity is required.'
        : 'Scan the current attendance QR and enter a valid enrollment number.',
    });
    return;
  }
  const authenticatedEnrollmentNo = authenticatedEnrollmentNumber(req, res);
  if (!authenticatedEnrollmentNo) return;
  try {
    const trustedDeviceId = trustedAttendanceDeviceId(req, res, sessionId, input.data.deviceId, false);
    const record = await markPresentWithLink({
      sessionId,
      publicToken: input.data.token,
      checkinProof: input.data.checkinProof,
      enrollmentNo: authenticatedEnrollmentNo,
      deviceId: trustedDeviceId,
      location: input.data.location,
    });
    const io = req.app.get('io') as SocketIOServer | undefined;
    io?.to(`session:${sessionId}:teachers`).emit('attendance:update', record);
    io?.to(`session:${sessionId}:participants`).emit('attendance:count', {
      present: record.presentCount,
    });
    res.status(201).json({ success: true, record });
  } catch (error) {
    if (respondWithWorkflowError(error, res)) return;
    throw error;
  }
}

export async function endAttendanceSessionHandler(
  req: AuthenticatedRequest,
  res: Response
) {
  const teacher = authenticatedTeacher(req, res);
  if (!teacher) return;
  const sessionId = parseSessionId(req, res);
  if (!sessionId) return;
  try {
    const report = await endAttendanceSession(sessionId, teacher.userId);
    const io = req.app.get('io') as SocketIOServer | undefined;
    io?.to(`session:${sessionId}:teachers`).emit('attendance:closed');
    io?.to(`session:${sessionId}:participants`).emit('attendance:closed');
    res.json({ success: true, report });
  } catch (error) {
    if (respondWithWorkflowError(error, res)) return;
    throw error;
  }
}

export async function saveAttendanceSessionHandler(
  req: AuthenticatedRequest,
  res: Response
) {
  const teacher = authenticatedTeacher(req, res);
  if (!teacher) return;
  const sessionId = parseSessionId(req, res);
  if (!sessionId) return;
  try {
    res.json({
      success: true,
      report: await saveAttendanceSession(sessionId, teacher.userId),
    });
  } catch (error) {
    if (respondWithWorkflowError(error, res)) return;
    throw error;
  }
}

export async function downloadAttendanceReportHandler(
  req: AuthenticatedRequest,
  res: Response
) {
  const sessionId = parseSessionId(req, res);
  if (!sessionId) return;
  const format = parseRouteParam(
    req,
    res,
    'format',
    z.enum(['pdf', 'xlsx']),
    'Choose a PDF or Excel report.'
  );
  if (!format) return;
  try {
    let report: Awaited<ReturnType<typeof getAttendanceSessionReport>>;
    if (req.auth?.role === 'SUPER_ADMIN') {
      report = await getAttendanceSessionReport(sessionId);
    } else {
      const teacher = authenticatedTeacher(req, res);
      if (!teacher) return;
      report = await getTeacherAttendanceSession(sessionId, teacher.userId);
    }
    if (report.session.status === 'ACTIVE') {
      res.status(409).json({ success: false, message: 'End the attendance session before downloading its report.' });
      return;
    }
    const { session, students, totals } = report;
    const date = new Date(session.startedAt).toISOString().slice(0, 10);
    const filename = `attendance-${session.sessionId}`;
    if (format === 'xlsx') {
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('Attendance');
      sheet.addRows([
        ['SAGAR INSTITUTE OF RESEARCH & TECHNOLOGY, BHOPAL'],
        ['ATTENDANCE REPORT'],
        ['Branch', session.branch, 'Semester', session.semester, 'Section', session.section],
        ['Subject', session.subjectName, 'Teacher', session.teacherName],
        ['Academic Year', session.academicYear, 'Lecture Number', session.lectureNumber],
        ['Date', date, 'Start Time', new Date(session.startedAt).toLocaleTimeString()],
        ['Total Students', totals.totalStudents, 'Present', totals.present, 'Absent', totals.absent],
        ['Attendance Percentage', `${totals.attendancePercentage}%`],
        [],
        ['#', 'Roll Number', 'Enrollment Number', 'Student Name', 'Status', 'Marked Time'],
        ...students.map((student, index) => [
          index + 1,
          student.rollNumber,
          student.enrollmentNo,
          student.name,
          student.status,
          student.markedAt ? new Date(student.markedAt).toLocaleTimeString() : '',
        ]),
      ]);
      sheet.getRow(1).font = { bold: true, size: 14 };
      sheet.getRow(2).font = { bold: true, size: 12 };
      sheet.getRow(10).font = { bold: true };
      sheet.columns = [
        { width: 8 },
        { width: 18 },
        { width: 24 },
        { width: 28 },
        { width: 14 },
        { width: 18 },
      ];
      const buffer = await workbook.xlsx.writeBuffer();
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}.xlsx"`);
      res.send(Buffer.from(buffer));
      return;
    }

    const document = new PDFDocument({ size: 'A4', margin: 40 });
    const chunks: Buffer[] = [];
    const bufferPromise = new Promise<Buffer>((resolve, reject) => {
      document.on('data', (chunk: Buffer) => chunks.push(chunk));
      document.on('end', () => resolve(Buffer.concat(chunks)));
      document.on('error', reject);
    });
    document.fontSize(14).font('Helvetica-Bold')
      .text('SAGAR INSTITUTE OF RESEARCH & TECHNOLOGY, BHOPAL', { align: 'center' });
    document.moveDown(0.5).fontSize(13).text('ATTENDANCE REPORT', { align: 'center' });
    document.moveDown().fontSize(9).font('Helvetica')
      .text(`Branch: ${session.branch}    Semester: ${session.semester}    Section: ${session.section}`)
      .text(`Subject: ${session.subjectName}    Teacher: ${session.teacherName}`)
      .text(`Academic Year: ${session.academicYear}    Lecture: ${session.lectureNumber}`)
      .text(`Date: ${date}    Start: ${new Date(session.startedAt).toLocaleTimeString()}    End: ${session.endedAt ? new Date(session.endedAt).toLocaleTimeString() : '—'}`)
      .text(`Students: ${totals.totalStudents}    Present: ${totals.present}    Absent: ${totals.absent}    Attendance: ${totals.attendancePercentage}%`);
    document.moveDown().font('Helvetica-Bold')
      .text('#    Roll Number    Enrollment Number    Student Name    Status    Marked Time');
    document.moveDown(0.3).font('Helvetica');
    students.forEach((student, index) => {
      if (document.y > 750) document.addPage();
      document.fontSize(8).text(
        `${index + 1}    ${student.rollNumber}    ${student.enrollmentNo}    ${student.name}    ${student.status}    ${student.markedAt ? new Date(student.markedAt).toLocaleTimeString() : '—'}`
      );
    });
    document.end();
    const buffer = await bufferPromise;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}.pdf"`);
    res.send(buffer);
  } catch (error) {
    if (respondWithWorkflowError(error, res)) return;
    throw error;
  }
}
