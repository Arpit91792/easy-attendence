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
export const STUDENT_DEVICE_COOKIE = 'smartattend_student_device';
const STUDENT_DEVICE_COOKIE_MAX_AGE = 10 * 365 * 24 * 60 * 60 * 1000;

export function hashStudentCredential(token: string) {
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

function deviceCookieOptions() {
  return {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: (env.NODE_ENV === 'production' ? 'none' : 'lax') as 'none' | 'lax',
    path: '/api',
    maxAge: STUDENT_DEVICE_COOKIE_MAX_AGE,
  };
}

export function setStudentSessionCookie(res: Response, token: string) {
  res.cookie(
    STUDENT_SESSION_COOKIE,
    token,
    sessionCookieOptions(env.STUDENT_SESSION_IDLE_MINUTES * 60_000)
  );
}

export function setStudentDeviceCookie(res: Response, token: string) {
  res.cookie(STUDENT_DEVICE_COOKIE, token, deviceCookieOptions());
}

export function clearStudentSessionCookie(res: Response) {
  const { maxAge: _maxAge, ...options } = sessionCookieOptions(0);
  res.clearCookie(STUDENT_SESSION_COOKIE, options);
}

export function normalizeEnrollmentNumber(enrollmentNo: string) {
  return enrollmentNo.trim().toUpperCase();
}

function enrollmentNumberPattern(enrollmentNo: string) {
  const normalized = normalizeEnrollmentNumber(enrollmentNo);
  const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped}$`, 'i');
}

function normalizeIdentityText(value: string) {
  return value.trim().replace(/\s+/g, ' ').toLocaleUpperCase();
}

function sessionExpiresAt(now = new Date()) {
  return new Date(now.getTime() + env.STUDENT_SESSION_IDLE_MINUTES * 60_000);
}

function sessionUpdate(token: string, userAgent: string | undefined, now: Date) {
  return {
    studentSessionTokenHash: hashStudentCredential(token),
    studentSessionCreatedAt: now,
    studentSessionLastActiveAt: now,
    studentSessionExpiresAt: sessionExpiresAt(now),
    studentSessionRevokedAt: null,
    studentSessionUserAgent: userAgent?.slice(0, 512),
  };
}

function studentProfile(student: {
  name: string;
  enrollmentNo: string;
  branch: string;
  semester: string;
  section: string;
  academicYear: string;
}) {
  return {
    name: student.name,
    enrollmentNo: student.enrollmentNo,
    branch: student.branch,
    semester: student.semester,
    section: student.section,
    academicYear: student.academicYear,
    deviceStatus: 'Permanently Registered',
  };
}

export interface StudentRegistrationInput {
  enrollmentNo: string;
  name: string;
  email?: string;
  mobileNumber?: string;
  branch: string;
  semester: string;
  section: string;
}

function registrationDetailsMatch(
  student: StudentRegistrationInput,
  existing: StudentRegistrationInput
) {
  return (
    normalizeEnrollmentNumber(student.enrollmentNo) ===
      normalizeEnrollmentNumber(existing.enrollmentNo) &&
    normalizeIdentityText(student.name) === normalizeIdentityText(existing.name) &&
    normalizeIdentityText(student.branch) === normalizeIdentityText(existing.branch) &&
    normalizeIdentityText(student.semester) === normalizeIdentityText(existing.semester) &&
    normalizeIdentityText(student.section) === normalizeIdentityText(existing.section)
  );
}

async function findMatchingAcademicYear(input: StudentRegistrationInput) {
  const branch = new RegExp(`^${input.branch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
  const semester = new RegExp(`^${input.semester.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
  const section = new RegExp(`^${input.section.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
  const classRecord = await AcademicClass.findOne({
    branch,
    semester,
    section,
    isActive: true,
  })
    .sort({ academicYear: -1, createdAt: -1 })
    .select('academicYear')
    .lean();
  return classRecord?.academicYear;
}

function registrationIdentityMatches(
  input: StudentRegistrationInput,
  student: {
    enrollmentNo: string;
    name: string;
    branch: string;
    semester: string;
    section: string;
  }
) {
  return registrationDetailsMatch(input, student);
}

export async function registerStudent(
  input: StudentRegistrationInput,
  existingDeviceToken?: string,
  userAgent?: string
) {
  const normalizedInput = {
    ...input,
    enrollmentNo: normalizeEnrollmentNumber(input.enrollmentNo),
    name: input.name.trim().replace(/\s+/g, ' '),
    branch: input.branch.trim().toUpperCase(),
    semester: input.semester.trim().toUpperCase(),
    section: input.section.trim(),
    email: input.email?.trim().toLowerCase() || undefined,
    mobileNumber: input.mobileNumber?.trim() || undefined,
  };
  const now = new Date();
  const deviceToken = randomBytes(32).toString('base64url');
  const sessionToken = randomBytes(32).toString('base64url');
  let existing = await Student.findOne({
    enrollmentNo: enrollmentNumberPattern(normalizedInput.enrollmentNo),
  })
    .sort({ isActive: -1, updatedAt: -1 })
    .select('+studentDeviceTokenHash')
    .lean();

  if (existing?.isActive && existing.studentDeviceTokenHash) {
    if (
      !existingDeviceToken ||
      existing.studentDeviceTokenHash !== hashStudentCredential(existingDeviceToken)
    ) {
      return { kind: 'device-bound' as const };
    }
    return startStudentSession(
      normalizedInput.enrollmentNo,
      existingDeviceToken,
      userAgent
    );
  }

  if (existing && existing.isActive &&
      !registrationIdentityMatches(normalizedInput, existing)) {
    return { kind: 'details-mismatch' as const };
  }
  if (
    existing &&
    !existing.isActive &&
    normalizeIdentityText(normalizedInput.name) !== normalizeIdentityText(existing.name)
  ) {
    return { kind: 'details-mismatch' as const };
  }
  if (existing && existing.studentDeviceRebindAllowed === false) {
    return { kind: 'reset-required' as const };
  }

  if (existing) {
    const active = existing.isActive;
    const academicYear = active
      ? existing.academicYear
      : await findMatchingAcademicYear(normalizedInput) || existing.academicYear;
    const updated = await Student.findOneAndUpdate(
      {
        _id: existing._id,
        isActive: active,
        studentDeviceRebindAllowed: { $ne: false },
        $or: [
          { studentDeviceTokenHash: null },
          { studentDeviceTokenHash: { $exists: false } },
        ],
      },
      {
        $set: {
          ...normalizedInput,
          academicYear,
          rollNumber: normalizedInput.enrollmentNo,
          isActive: true,
          portalAccessEnabled: true,
          studentDeviceTokenHash: hashStudentCredential(deviceToken),
          studentDeviceBoundAt: now,
          studentDeviceRevokedAt: null,
          studentDeviceRebindAllowed: false,
          ...sessionUpdate(sessionToken, userAgent, now),
        },
      },
      { new: true, runValidators: true }
    )
      .select('name enrollmentNo branch semester section academicYear')
      .lean();
    if (!updated) {
      return classifyRegistrationRace(
        normalizedInput.enrollmentNo,
        existingDeviceToken ? hashStudentCredential(existingDeviceToken) : undefined
      );
    }
    return {
      kind: 'created' as const,
      deviceToken,
      sessionToken,
      student: studentProfile(updated),
    };
  }

  const academicYear = await findMatchingAcademicYear(normalizedInput);
  if (!academicYear) return { kind: 'no-active-class' as const };
  try {
    const [created] = await Student.create([{
      ...normalizedInput,
      rollNumber: normalizedInput.enrollmentNo,
      academicYear,
      isActive: true,
      portalAccessEnabled: true,
      studentDeviceTokenHash: hashStudentCredential(deviceToken),
      studentDeviceBoundAt: now,
      studentDeviceRevokedAt: null,
      studentDeviceRebindAllowed: false,
      ...sessionUpdate(sessionToken, userAgent, now),
    }]);
    return {
      kind: 'created' as const,
      deviceToken,
      sessionToken,
      student: studentProfile(created),
    };
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    existing = await Student.findOne({
      enrollmentNo: enrollmentNumberPattern(normalizedInput.enrollmentNo),
    })
      .sort({ isActive: -1, updatedAt: -1 })
      .select('+studentDeviceTokenHash')
      .lean();
    if (existing?.studentDeviceTokenHash) return { kind: 'device-bound' as const };
    return { kind: 'duplicate' as const };
  }
}

function isDuplicateKeyError(error: unknown): error is { code: number } {
  return typeof error === 'object' && error !== null && 'code' in error &&
    error.code === 11000;
}

async function classifyRegistrationRace(enrollmentNo: string, deviceHash?: string) {
  const existing = await Student.findOne({
    enrollmentNo: enrollmentNumberPattern(enrollmentNo),
  })
    .select('+studentDeviceTokenHash')
    .lean();
  if (existing?.studentDeviceTokenHash &&
      existing.studentDeviceTokenHash !== deviceHash) {
    return { kind: 'device-bound' as const };
  }
  return { kind: 'duplicate' as const };
}

async function startStudentSession(
  enrollmentNo: string,
  deviceToken: string,
  userAgent?: string
) {
  const now = new Date();
  const sessionToken = randomBytes(32).toString('base64url');
  const student = await Student.findOneAndUpdate(
    {
      enrollmentNo: enrollmentNumberPattern(enrollmentNo),
      isActive: true,
      portalAccessEnabled: true,
      studentDeviceTokenHash: hashStudentCredential(deviceToken),
    },
    { $set: sessionUpdate(sessionToken, userAgent, now) },
    { new: true, runValidators: true }
  )
    .select('name enrollmentNo branch semester section academicYear')
    .lean();
  if (!student) return { kind: 'device-bound' as const };
  return {
    kind: 'created' as const,
    deviceToken,
    sessionToken,
    student: studentProfile(student),
  };
}

export async function registerStudentSession(
  enrollmentNo: string,
  deviceToken: string | undefined,
  userAgent?: string
) {
  const normalizedEnrollmentNo = normalizeEnrollmentNumber(enrollmentNo);
  if (!deviceToken) {
    const boundStudent = await Student.exists({
      enrollmentNo: enrollmentNumberPattern(normalizedEnrollmentNo),
      isActive: true,
      studentDeviceTokenHash: { $type: 'string' },
    });
    return boundStudent
      ? { kind: 'device-bound' as const }
      : { kind: 'device-registration-required' as const };
  }
  const student = await Student.findOne({
    enrollmentNo: enrollmentNumberPattern(normalizedEnrollmentNo),
    isActive: true,
    portalAccessEnabled: true,
  })
    .select('+studentDeviceTokenHash')
    .lean();
  if (!student) return { kind: 'unavailable' as const };
  if (!student.studentDeviceTokenHash) {
    return { kind: 'device-registration-required' as const };
  }
  if (student.studentDeviceTokenHash !== hashStudentCredential(deviceToken)) {
    return { kind: 'device-bound' as const };
  }
  return startStudentSession(normalizedEnrollmentNo, deviceToken, userAgent);
}

export async function getStudentForSession(sessionToken: string, deviceToken: string) {
  const now = new Date();
  return Student.findOneAndUpdate(
    {
      isActive: true,
      portalAccessEnabled: true,
      studentSessionTokenHash: hashStudentCredential(sessionToken),
      studentDeviceTokenHash: hashStudentCredential(deviceToken),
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

export async function revokeStudentSession(token?: string, deviceToken?: string) {
  if (!token || !deviceToken) return;
  const now = new Date();
  await Student.updateOne(
    {
      studentSessionTokenHash: hashStudentCredential(token),
      studentDeviceTokenHash: hashStudentCredential(deviceToken),
    },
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

export interface StudentAttendanceFilters {
  from?: Date;
  to?: Date;
  classId?: string;
  semester?: string;
  page: number;
  pageSize: number;
}

export function calculateAttendanceTotals(
  eligibleSessionIds: string[],
  records: Array<{ sessionId: string; status: string }>
) {
  const eligible = new Set(eligibleSessionIds);
  const present = new Set(
    records
      .filter((record) => record.status === 'PRESENT' && eligible.has(record.sessionId))
      .map((record) => record.sessionId)
  );
  const totalSessions = eligible.size;
  const presentCount = present.size;
  return {
    totalSessions,
    presentCount,
    absentCount: totalSessions - presentCount,
    attendancePercentage: totalSessions === 0
      ? 0
      : Math.round((presentCount / totalSessions) * 100),
  };
}

export async function getStudentDashboard(
  studentId: string,
  filters: StudentAttendanceFilters
) {
  const student = await Student.findOne({ _id: studentId, isActive: true })
    .select('name enrollmentNo branch semester section academicYear studentSessionExpiresAt +studentDeviceTokenHash')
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

  const eligibleSessionQuery: Record<string, unknown> = {
    status: { $in: ['ENDED', 'EXPIRED'] },
    $or: [
      { enrolledStudentIds: student._id },
      ...(classes.length > 0
        ? [{
            enrolledStudentIds: { $size: 0 },
            classId: { $in: classes.map((classRecord) => classRecord._id) },
          }]
        : []),
    ],
  };
  const queriedSessions = await AttendanceSession.find(eligibleSessionQuery)
    .select('sessionId startedAt classId subjectId')
    .sort({ startedAt: -1, sessionId: 1 })
    .lean();
  const sessionsBySessionId = new Map(
    queriedSessions.map((session) => [session.sessionId, session])
  );
  const sessions = [...sessionsBySessionId.values()];
  const sessionIds = sessions.map((session) => session.sessionId);
  const records = sessionIds.length > 0
    ? await AttendanceRecord.find({
        studentId: student._id,
        sessionId: { $in: sessionIds },
      })
        .select('sessionId status markedAt')
        .lean()
    : [];
  const attendanceTotals = calculateAttendanceTotals(
    sessionIds,
    records.map((record) => ({ sessionId: record.sessionId, status: record.status }))
  );
  const [historyClasses, historySubjects] = await Promise.all([
    AcademicClass.find({ _id: { $in: sessions.map((session) => session.classId) } })
      .select('branch semester section collegeName')
      .lean(),
    Subject.find({ _id: { $in: sessions.map((session) => session.subjectId) } })
      .select('name code')
      .lean(),
  ]);
  const historyClassesById = new Map(historyClasses.map((classRecord) => [String(classRecord._id), classRecord]));
  const historySubjectsById = new Map(historySubjects.map((subject) => [String(subject._id), subject]));
  const filterClasses = new Map([
    ...classes.map((classRecord) => [String(classRecord._id), classRecord] as const),
    ...historyClasses.map((classRecord) => [String(classRecord._id), classRecord] as const),
  ]);
  const presentSessionIds = new Set(
    records
      .filter((record) => record.status === 'PRESENT')
      .map((record) => record.sessionId)
  );
  const monthlyAttendance = new Map<string, { totalSessions: number; presentCount: number }>();
  for (const attendanceSession of sessions) {
    const month = attendanceSession.startedAt.toISOString().slice(0, 7);
    const summary = monthlyAttendance.get(month) || { totalSessions: 0, presentCount: 0 };
    summary.totalSessions += 1;
    if (presentSessionIds.has(attendanceSession.sessionId)) summary.presentCount += 1;
    monthlyAttendance.set(month, summary);
  }
  const filteredSessions = sessions.filter((attendanceSession) => {
    if (filters.from && attendanceSession.startedAt < filters.from) return false;
    if (filters.to && attendanceSession.startedAt > filters.to) return false;
    if (filters.classId && String(attendanceSession.classId) !== filters.classId) return false;
    if (
      filters.semester &&
      historyClassesById.get(String(attendanceSession.classId))?.semester.toLocaleUpperCase() !==
        filters.semester.toLocaleUpperCase()
    ) return false;
    return true;
  });
  const totalRecords = filteredSessions.length;
  const totalPages = Math.ceil(totalRecords / filters.pageSize);
  const page = Math.min(filters.page, Math.max(totalPages, 1));
  const pageSessions = filteredSessions.slice(
    (page - 1) * filters.pageSize,
    page * filters.pageSize
  );
  const recordsBySessionId = new Map<string, (typeof records)[number]>();
  for (const record of records) {
    const existing = recordsBySessionId.get(record.sessionId);
    if (!existing || record.status === 'PRESENT') {
      recordsBySessionId.set(record.sessionId, record);
    }
  }

  return {
    student: {
      name: student.name,
      enrollmentNo: student.enrollmentNo,
      branch: student.branch,
      semester: student.semester,
      section: student.section,
      academicYear: student.academicYear,
      registeredAt: student.createdAt,
      deviceStatus: student.studentDeviceTokenHash
        ? 'Permanently Registered'
        : 'Reset Required',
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
      ...attendanceTotals,
      classFilters: [...filterClasses.entries()].map(([id, classRecord]) => ({
        id,
        collegeName: classRecord.collegeName,
        branch: classRecord.branch,
        semester: classRecord.semester,
        section: classRecord.section,
      })),
      monthlySummary: [...monthlyAttendance.entries()]
        .sort(([left], [right]) => right.localeCompare(left))
        .slice(0, 12)
        .map(([month, summary]) => ({
          month,
          ...summary,
          absentCount: summary.totalSessions - summary.presentCount,
          attendancePercentage: summary.totalSessions === 0
            ? 0
            : Math.round((summary.presentCount / summary.totalSessions) * 100),
        })),
      records: pageSessions.map((attendanceSession) => {
        const classRecord = historyClassesById.get(String(attendanceSession.classId));
        const subject = historySubjectsById.get(String(attendanceSession.subjectId));
        const record = recordsBySessionId.get(attendanceSession.sessionId);
        return {
          sessionId: attendanceSession.sessionId,
          date: attendanceSession.startedAt,
          classId: String(attendanceSession.classId),
          className: classRecord?.collegeName || 'Class',
          subjectName: subject?.name || subject?.code || 'Attendance',
          branch: classRecord?.branch || '',
          semester: classRecord?.semester || '',
          section: classRecord?.section || '',
          status: record?.status === 'PRESENT' ? 'PRESENT' : 'ABSENT',
          markedAt: record?.markedAt,
        };
      }),
      pagination: {
        page,
        pageSize: filters.pageSize,
        total: totalRecords,
        totalPages,
      },
    },
  };
}