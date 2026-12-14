import { createPublicKey, randomBytes, randomUUID, verify as verifySignature } from 'crypto';
import jwt from 'jsonwebtoken';
import { Types } from 'mongoose';
import { env } from '../config/env';
import { AttendanceRecord } from '../models/AttendanceRecord';
import { AttendanceSession } from '../models/AttendanceSession';
import { Enrollment } from '../models/Enrollment';
import { Student } from '../models/Student';
import { StudentDevice } from '../models/StudentDevice';
import { StudentPortalLoginChallenge } from '../models/StudentPortalLoginChallenge';

const LOGIN_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const STUDENT_TOKEN_TTL_SECONDS = 12 * 60 * 60;

export class StudentPortalError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
    readonly code: string
  ) {
    super(message);
    this.name = 'StudentPortalError';
  }
}

export interface StudentPortalIdentity {
  studentId: string;
  deviceId: string;
}

export interface StudentHistoryFilters {
  status?: 'ALL' | 'PRESENT' | 'ABSENT';
  from?: Date;
  to?: Date;
  className?: string;
  month?: string;
  semester?: string;
  search?: string;
  page: number;
  limit: number;
}

function decodeBase64Url(value: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new StudentPortalError('Invalid device signature.', 401, 'INVALID_DEVICE_PROOF');
  }
  return Buffer.from(value, 'base64url');
}

function signatureRawToDer(raw: Buffer) {
  if (raw.length !== 64) {
    throw new StudentPortalError('Invalid device signature.', 401, 'INVALID_DEVICE_PROOF');
  }
  const integer = (part: Buffer) => {
    let value = part;
    while (value.length > 1 && value[0] === 0) value = value.subarray(1);
    if (value[0] & 0x80) value = Buffer.concat([Buffer.from([0]), value]);
    return Buffer.concat([Buffer.from([0x02, value.length]), value]);
  };
  const r = integer(raw.subarray(0, 32));
  const s = integer(raw.subarray(32));
  const body = Buffer.concat([r, s]);
  return Buffer.concat([Buffer.from([0x30, body.length]), body]);
}

export function verifyStudentDeviceProof(
  encodedPublicKey: string,
  challenge: string,
  encodedSignature: string
) {
  const signature = signatureRawToDer(decodeBase64Url(encodedSignature));
  try {
    const publicKey = createPublicKey({
      key: Buffer.from(encodedPublicKey, 'base64'),
      format: 'der',
      type: 'spki',
    });
    return verifySignature(
      'sha256',
      Buffer.from(challenge, 'utf8'),
      publicKey,
      signature
    );
  } catch {
    return false;
  }
}

export function validateStudentDevicePublicKey(publicKey: string) {
  let key;
  try {
    key = createPublicKey({
      key: Buffer.from(publicKey, 'base64'),
      format: 'der',
      type: 'spki',
    });
  } catch {
    throw new StudentPortalError('Provide a valid P-256 device public key.', 400, 'INVALID_PUBLIC_KEY');
  }
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    throw new StudentPortalError('Provide a valid P-256 device public key.', 400, 'INVALID_PUBLIC_KEY');
  }
}

export async function createStudentLoginChallenge(enrollmentNo: string, deviceId: string) {
  const student = await Student.findOne({
    enrollmentNo: enrollmentNo.trim().toUpperCase(),
    isActive: true,
  }).select('_id');
  if (!student) {
    throw new StudentPortalError(
      'No active student account is available for this device.',
      401,
      'STUDENT_DEVICE_NOT_REGISTERED'
    );
  }
  const device = await StudentDevice.findOne({
    deviceId,
    studentId: student._id,
    isActive: true,
  }).select('_id');
  if (!device) {
    throw new StudentPortalError(
      'No active student account is available for this device.',
      401,
      'STUDENT_DEVICE_NOT_REGISTERED'
    );
  }

  const challengeId = randomUUID();
  const challenge = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + LOGIN_CHALLENGE_TTL_MS);
  await StudentPortalLoginChallenge.create({
    challengeId,
    challenge,
    studentId: student._id,
    deviceId,
    expiresAt,
  });
  return { challengeId, challenge, expiresAt };
}

export async function authenticateStudentDevice(
  challengeId: string,
  deviceId: string,
  encodedSignature: string
) {
  const now = new Date();
  const challenge = await StudentPortalLoginChallenge.findOne({
    challengeId,
    deviceId,
    expiresAt: { $gt: now },
  }).lean();
  if (!challenge) {
    throw new StudentPortalError(
      'The device verification has expired. Try signing in again.',
      401,
      'CHALLENGE_EXPIRED'
    );
  }
  const device = await StudentDevice.findOne({
    studentId: challenge.studentId,
    deviceId,
    isActive: true,
  }).select('publicKey');
  const student = await Student.findOne({
    _id: challenge.studentId,
    isActive: true,
  }).select('_id');
  if (!device || !student) {
    throw new StudentPortalError(
      'The registered student device is unavailable.',
      401,
      'DEVICE_REVOKED'
    );
  }

  const valid = verifyStudentDeviceProof(
    device.publicKey,
    challenge.challenge,
    encodedSignature
  );
  if (!valid) {
    throw new StudentPortalError('This device could not be verified.', 401, 'INVALID_DEVICE_PROOF');
  }

  const consumed = await StudentPortalLoginChallenge.findOneAndDelete({
    _id: challenge._id,
    expiresAt: { $gt: now },
  });
  if (!consumed) {
    throw new StudentPortalError(
      'This device verification has already been used. Try signing in again.',
      401,
      'CHALLENGE_USED'
    );
  }

  const token = jwt.sign(
    { role: 'STUDENT', deviceId },
    env.JWT_SECRET,
    { subject: String(student._id), expiresIn: STUDENT_TOKEN_TTL_SECONDS }
  );
  return { token, studentId: String(student._id) };
}

export async function authenticateStudentToken(token: string): Promise<StudentPortalIdentity | null> {
  try {
    const payload = jwt.verify(token, env.JWT_SECRET);
    if (
      typeof payload === 'string' ||
      typeof payload.sub !== 'string' ||
      payload.role !== 'STUDENT' ||
      typeof payload.deviceId !== 'string'
    ) {
      return null;
    }
    const [student, device] = await Promise.all([
      Student.findOne({ _id: payload.sub, isActive: true }).select('_id'),
      StudentDevice.findOne({
        studentId: payload.sub,
        deviceId: payload.deviceId,
        isActive: true,
      }).select('_id'),
    ]);
    return student && device
      ? { studentId: String(student._id), deviceId: payload.deviceId }
      : null;
  } catch {
    return null;
  }
}

export async function getStudentPortalProfile(studentId: string) {
  const student = await Student.findOne({ _id: studentId, isActive: true })
    .select('name enrollmentNo branch semester section academicYear isActive')
    .lean();
  if (!student) {
    throw new StudentPortalError('Student account is unavailable.', 401, 'STUDENT_UNAVAILABLE');
  }
  const device = await StudentDevice.findOne({ studentId, isActive: true })
    .select('deviceId createdAt')
    .lean();
  return {
    id: String(student._id),
    name: student.name,
    enrollmentNo: student.enrollmentNo,
    branch: student.branch,
    semester: student.semester,
    section: student.section,
    academicYear: student.academicYear,
    accountStatus: 'Active',
    deviceRegistrationStatus: device ? 'Registered' : 'Not registered',
    deviceRegisteredAt: device?.createdAt,
  };
}

interface EligibleSession {
  sessionId: string;
  classId: Types.ObjectId;
  subjectId: Types.ObjectId;
  lectureNumber: number;
  academicYear: string;
  startedAt: Date;
  endedAt?: Date;
  status: string;
  enrolledStudentIds: Types.ObjectId[];
  class: {
    branch: string;
    semester: string;
    section: string;
    kind: string;
    geofencing?: { enabled: boolean; radius?: number };
  };
  subject: { name: string };
}

export function calculateStudentAttendanceSummary(
  eligibleSessionIds: string[],
  presentSessionIds: string[]
) {
  const eligible = new Set(eligibleSessionIds);
  const present = new Set(presentSessionIds.filter((sessionId) => eligible.has(sessionId)));
  const totalSessions = eligible.size;
  const presentSessions = present.size;
  return {
    totalSessions,
    presentSessions,
    absentSessions: totalSessions - presentSessions,
    attendancePercentage:
      totalSessions === 0 ? 0 : Math.round((presentSessions / totalSessions) * 10000) / 100,
  };
}

async function getEligibleSessions(studentId: string): Promise<EligibleSession[]> {
  const studentObjectId = new Types.ObjectId(studentId);
  const activeEnrollments = await Enrollment.find({
    studentId: studentObjectId,
    isActive: true,
  }).select('classId enrolledAt').lean();
  const enrolledClassIds = activeEnrollments.map(({ classId }) => classId);
  const sessions = await AttendanceSession.find({
    status: { $in: ['ENDED', 'EXPIRED'] },
    $or: [
      { enrolledStudentIds: studentObjectId },
      {
        $or: [
          { enrolledStudentIds: { $size: 0 } },
          { enrolledStudentIds: { $exists: false } },
        ],
        classId: { $in: enrolledClassIds },
      },
    ],
  })
    .select('sessionId classId subjectId lectureNumber academicYear startedAt endedAt status enrolledStudentIds')
    .populate('classId', 'kind branch semester section geofencing')
    .populate('subjectId', 'name')
    .sort({ startedAt: -1, sessionId: -1 })
    .lean();

  return sessions.flatMap((session) => {
    const classInfo = session.classId as unknown as EligibleSession['class'] | null;
    const subjectInfo = session.subjectId as unknown as EligibleSession['subject'] | null;
    const populatedClass = session.classId as unknown as { _id?: Types.ObjectId } | null;
    const classObjectId = populatedClass?._id || session.classId as Types.ObjectId;
    const rosterSnapshot = session.enrolledStudentIds || [];
    const enrolledInSnapshot = rosterSnapshot.some(
      (enrolledId) => String(enrolledId) === studentId
    );
    const legacyEnrollment = activeEnrollments.find(
      (enrollment) => String(enrollment.classId) === String(classObjectId)
    );
    const enrolledInLegacyClass =
      rosterSnapshot.length === 0 &&
      Boolean(
        legacyEnrollment &&
        (!legacyEnrollment.enrolledAt || legacyEnrollment.enrolledAt <= session.startedAt)
      );
    if (
      !classInfo ||
      !subjectInfo ||
      (classInfo.kind && classInfo.kind !== 'CLASS') ||
      (!enrolledInSnapshot && !enrolledInLegacyClass)
    ) {
      return [];
    }
    return [{
      ...session,
      classId: classObjectId,
      subjectId: session.subjectId as unknown as Types.ObjectId,
      class: classInfo,
      subject: subjectInfo,
    }];
  });
}

type StudentAttendanceRecord = {
  status: string;
  markedAt?: Date;
  locationVerification?: { enabled: boolean; verified: boolean };
};

function sessionOutput(session: EligibleSession, record: StudentAttendanceRecord | undefined) {
  return {
    sessionId: session.sessionId,
    sessionNumber: session.lectureNumber,
    className: session.subject.name,
    branch: session.class.branch,
    semester: session.class.semester,
    section: session.class.section,
    sessionDate: session.startedAt,
    startedAt: session.startedAt,
    endedAt: session.endedAt,
    attendanceStatus: record?.status === 'PRESENT' ? 'PRESENT' : 'ABSENT',
    markedAt: record?.status === 'PRESENT' ? record.markedAt : undefined,
    gpsVerificationStatus: record?.locationVerification?.enabled
      ? record.locationVerification.verified ? 'VERIFIED' : 'NOT_VERIFIED'
      : 'NOT_APPLICABLE',
    geofenceRadius: session.class.geofencing?.enabled
      ? session.class.geofencing.radius
      : undefined,
  };
}

async function loadEligibleRecords(studentId: string, sessions: EligibleSession[]) {
  if (sessions.length === 0) return new Map<string, StudentAttendanceRecord>();
  const records = await AttendanceRecord.find({
    studentId: new Types.ObjectId(studentId),
    sessionId: { $in: sessions.map(({ sessionId }) => sessionId) },
  })
    .select('sessionId status markedAt locationVerification')
    .lean();
  return new Map<string, StudentAttendanceRecord>(
    records.map((record) => [record.sessionId, record])
  );
}

export async function getStudentAttendanceSummary(studentId: string) {
  const sessions = await getEligibleSessions(studentId);
  const records = await loadEligibleRecords(studentId, sessions);
  const presentSessionIds = sessions
    .filter((session) => records.get(session.sessionId)?.status === 'PRESENT')
    .map((session) => session.sessionId);
  return calculateStudentAttendanceSummary(
    sessions.map((session) => session.sessionId),
    presentSessionIds
  );
}

function filterSessions(
  sessions: EligibleSession[],
  records: Map<string, StudentAttendanceRecord>,
  filters: StudentHistoryFilters
) {
  return sessions.filter((session) => {
    const record = records.get(session.sessionId);
    const status = record?.status === 'PRESENT' ? 'PRESENT' : 'ABSENT';
    const date = session.startedAt;
    if (filters.status && filters.status !== 'ALL' && filters.status !== status) return false;
    if (filters.from && date < filters.from) return false;
    if (filters.to && date > filters.to) return false;
    if (filters.month) {
      const monthParts = new Intl.DateTimeFormat('en', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
      }).formatToParts(date);
      const month = `${monthParts.find((part) => part.type === 'year')?.value}-${monthParts.find((part) => part.type === 'month')?.value}`;
      if (month !== filters.month) return false;
    }
    if (filters.semester && session.class.semester !== filters.semester) return false;
    if (
      filters.className &&
      !session.subject.name.toLocaleLowerCase().includes(filters.className.toLocaleLowerCase())
    ) {
      return false;
    }
    if (filters.search) {
      const haystack = [
        session.subject.name,
        session.class.branch,
        session.class.semester,
        session.class.section,
      ].join(' ').toLocaleLowerCase();
      if (!haystack.includes(filters.search.toLocaleLowerCase())) return false;
    }
    return true;
  });
}

export async function getStudentAttendanceHistory(
  studentId: string,
  filters: StudentHistoryFilters
) {
  const sessions = await getEligibleSessions(studentId);
  const records = await loadEligibleRecords(studentId, sessions);
  const filtered = filterSessions(sessions, records, filters);
  const total = filtered.length;
  const start = (filters.page - 1) * filters.limit;
  return {
    sessions: filtered
      .slice(start, start + filters.limit)
      .map((session) => sessionOutput(session, records.get(session.sessionId))),
    pagination: {
      page: filters.page,
      limit: filters.limit,
      total,
      pages: Math.ceil(total / filters.limit),
    },
  };
}

export async function getStudentAttendanceSessionDetail(studentId: string, sessionId: string) {
  const sessions = await getEligibleSessions(studentId);
  const session = sessions.find((item) => item.sessionId === sessionId);
  if (!session) {
    throw new StudentPortalError('Attendance session not found.', 404, 'SESSION_NOT_FOUND');
  }
  const record = await AttendanceRecord.findOne({
    studentId: new Types.ObjectId(studentId),
    sessionId,
  })
    .select('status markedAt locationVerification')
    .lean();
  return sessionOutput(session, record || undefined);
}

export async function registerStudentDevice(input: {
  enrollmentNo: string;
  deviceId: string;
  publicKey: string;
  registeredBy: string;
}) {
  validateStudentDevicePublicKey(input.publicKey);
  const student = await Student.findOne({
    enrollmentNo: input.enrollmentNo.trim().toUpperCase(),
    isActive: true,
  }).select('_id');
  if (!student) {
    throw new StudentPortalError('Active student was not found.', 404, 'STUDENT_NOT_FOUND');
  }
  const existing = await StudentDevice.findOne({
    studentId: student._id,
    isActive: true,
  }).select('_id');
  if (existing) {
    throw new StudentPortalError(
      'This student already has a registered device. Reset it before registering a replacement.',
      409,
      'DEVICE_ALREADY_REGISTERED'
    );
  }
  try {
    const device = await StudentDevice.create({
      studentId: student._id,
      deviceId: input.deviceId,
      publicKey: input.publicKey,
      isActive: true,
      registeredBy: new Types.ObjectId(input.registeredBy),
    });
    return { studentId: String(student._id), deviceId: device.deviceId };
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 11000
    ) {
      throw new StudentPortalError(
        'This device is already registered to another student.',
        409,
        'DEVICE_ALREADY_REGISTERED'
      );
    }
    throw error;
  }
}

export async function resetStudentDevice(enrollmentNo: string) {
  const student = await Student.findOne({
    enrollmentNo: enrollmentNo.trim().toUpperCase(),
    isActive: true,
  }).select('_id');
  if (!student) {
    throw new StudentPortalError('Active student was not found.', 404, 'STUDENT_NOT_FOUND');
  }
  const device = await StudentDevice.findOneAndUpdate(
    { studentId: student._id, isActive: true },
    { $set: { isActive: false, replacedAt: new Date() } },
    { new: true }
  ).select('deviceId');
  if (!device) {
    throw new StudentPortalError('This student has no registered device.', 404, 'DEVICE_NOT_FOUND');
  }
  return { studentId: String(student._id), deviceId: device.deviceId };
}