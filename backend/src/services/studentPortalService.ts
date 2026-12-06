import { createHash, randomBytes } from 'crypto';
import { Response } from 'express';
import { AcademicClass } from '../models/AcademicClass';
import { AttendanceRecord } from '../models/AttendanceRecord';
import { AttendanceSession } from '../models/AttendanceSession';
import { Enrollment } from '../models/Enrollment';
import { Student } from '../models/Student';
import { Subject } from '../models/Subject';
import { env } from '../config/env';

export const STUDENT_SESSION_COOKIE = 'smartattend_student';

function hashSessionToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function sessionCookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: (env.NODE_ENV === 'production' ? 'none' : 'lax') as 'none' | 'lax',
    path: '/api',
    maxAge,
  };
}

export function setStudentSessionCookie(res: Response, token: string) {
  res.cookie(
    STUDENT_SESSION_COOKIE,
    token,
    sessionCookieOptions(env.STUDENT_SESSION_IDLE_MINUTES * 60_000)
  );
}

export function clearStudentSessionCookie(res: Response) {
  const { maxAge: _maxAge, ...options } = sessionCookieOptions(0);
  res.clearCookie(STUDENT_SESSION_COOKIE, options);
}

export function normalizeEnrollmentNumber(enrollmentNo: string) {
  return enrollmentNo.trim().toUpperCase();
}

function sessionExpiresAt(now = new Date()) {
  return new Date(now.getTime() + env.STUDENT_SESSION_IDLE_MINUTES * 60_000);
}

export async function registerStudentSession(
  enrollmentNo: string,
  userAgent?: string
) {
  const normalizedEnrollmentNo = normalizeEnrollmentNumber(enrollmentNo);
  const now = new Date();
  const token = randomBytes(32).toString('base64url');
  const student = await Student.findOneAndUpdate(
    {
      enrollmentNo: normalizedEnrollmentNo,
      isActive: true,
      portalAccessEnabled: true,
      $or: [
        { studentSessionTokenHash: { $exists: false } },
        { studentSessionTokenHash: null },
        { studentSessionExpiresAt: { $lte: now } },
      ],
    },
    {
      $set: {
        studentSessionTokenHash: hashSessionToken(token),
        studentSessionCreatedAt: now,
        studentSessionLastActiveAt: now,
        studentSessionExpiresAt: sessionExpiresAt(now),
        studentSessionRevokedAt: null,
        studentSessionUserAgent: userAgent?.slice(0, 512),
      },
    },
    { new: true, runValidators: true }
  )
    .select('name enrollmentNo branch semester section academicYear createdAt')
    .lean();

  if (!student) {
    const existing = await Student.findOne({
      enrollmentNo: normalizedEnrollmentNo,
      isActive: true,
      portalAccessEnabled: true,
    })
      .select('+studentSessionTokenHash studentSessionExpiresAt')
      .lean();
    if (
      existing?.studentSessionTokenHash &&
      existing.studentSessionExpiresAt &&
      existing.studentSessionExpiresAt > now
    ) {
      return { kind: 'already-active' as const };
    }
    return { kind: 'unavailable' as const };
  }

  return { kind: 'created' as const, token, student };
}

export async function getStudentForSession(token: string) {
  const now = new Date();
  return Student.findOneAndUpdate(
    {
      isActive: true,
      portalAccessEnabled: true,
      studentSessionTokenHash: hashSessionToken(token),
      studentSessionExpiresAt: { $gt: now },
      studentSessionRevokedAt: null,
    },
    {
      $set: {
        studentSessionLastActiveAt: now,
        studentSessionExpiresAt: sessionExpiresAt(now),
      },
    },
    { new: true }
  )
    .select('name enrollmentNo branch semester section academicYear studentSessionExpiresAt')
    .lean();
}

export async function revokeStudentSession(token?: string) {
  if (!token) return;
  const now = new Date();
  await Student.updateOne(
    { studentSessionTokenHash: hashSessionToken(token) },
    {
      $set: {
        studentSessionTokenHash: null,
        studentSessionRevokedAt: now,
      },
      $unset: {
        studentSessionExpiresAt: 1,
        studentSessionUserAgent: 1,
      },
    }
  );
}

export async function getStudentDashboard(studentId: string) {
  const student = await Student.findOne({ _id: studentId, isActive: true })
    .select('name enrollmentNo branch semester section academicYear studentSessionExpiresAt')
    .lean();
  if (!student) return null;

  const enrollments = await Enrollment.find({ studentId: student._id, isActive: true })
    .select('classId')
    .lean();
  const classes = enrollments.length
    ? await AcademicClass.find({
        _id: { $in: enrollments.map((enrollment) => enrollment.classId) },
        isActive: true,
      })
        .select('collegeName branch semester section academicYear')
        .sort({ branch: 1, semester: 1, section: 1 })
        .lean()
    : [];

  const records = await AttendanceRecord.find({ studentId: student._id })
    .select('sessionId status markedAt createdAt')
    .sort({ createdAt: -1 })
    .limit(10)
    .lean();
  const totalAttendance = await AttendanceRecord.countDocuments({ studentId: student._id });
  const presentCount = await AttendanceRecord.countDocuments({
    studentId: student._id,
    status: 'PRESENT',
  });
  const sessions = records.length
    ? await AttendanceSession.find({
        sessionId: { $in: records.map((record) => record.sessionId) },
      })
        .select('sessionId startedAt classId subjectId')
        .lean()
    : [];
  const sessionsById = new Map(sessions.map((session) => [session.sessionId, session]));
  const [historyClasses, historySubjects] = await Promise.all([
    AcademicClass.find({ _id: { $in: sessions.map((session) => session.classId) } })
      .select('branch semester section')
      .lean(),
    Subject.find({ _id: { $in: sessions.map((session) => session.subjectId) } })
      .select('name code')
      .lean(),
  ]);
  const historyClassesById = new Map(historyClasses.map((classRecord) => [String(classRecord._id), classRecord]));
  const historySubjectsById = new Map(historySubjects.map((subject) => [String(subject._id), subject]));

  return {
    student: {
      name: student.name,
      enrollmentNo: student.enrollmentNo,
      branch: student.branch,
      semester: student.semester,
      section: student.section,
      academicYear: student.academicYear,
      registeredAt: student.createdAt,
      deviceStatus:
        student.studentSessionExpiresAt && student.studentSessionExpiresAt > new Date()
          ? 'Active on One Device'
          : 'Not Registered',
    },
    classes: classes.map((classRecord) => ({
      id: String(classRecord._id),
      collegeName: classRecord.collegeName,
      branch: classRecord.branch,
      semester: classRecord.semester,
      section: classRecord.section,
      academicYear: classRecord.academicYear,
    })),
    attendance: {
      totalSessions: totalAttendance,
      presentCount,
      attendancePercentage:
        totalAttendance === 0 ? 0 : Math.round((presentCount / totalAttendance) * 100),
      recentHistory: records.map((record) => {
        const session = sessionsById.get(record.sessionId);
        const classRecord = session
          ? historyClassesById.get(String(session.classId))
          : undefined;
        const subject = session
          ? historySubjectsById.get(String(session.subjectId))
          : undefined;
        return {
          sessionId: record.sessionId,
          date: session?.startedAt || record.createdAt,
          status: record.status,
          markedAt: record.markedAt,
          className: classRecord
            ? `${classRecord.branch || ''} · Semester ${classRecord.semester || ''} · Section ${classRecord.section || ''}`
            : 'Class',
          subjectName: subject?.name || subject?.code || 'Attendance',
        };
      }),
    },
  };
}