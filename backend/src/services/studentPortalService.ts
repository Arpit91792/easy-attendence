import { createPublicKey, randomBytes, randomUUID, verify as verifySignature } from 'crypto';
import jwt from 'jsonwebtoken';
import { Types } from 'mongoose';
import { env } from '../config/env';
import { AcademicClass } from '../models/AcademicClass';
import { AttendanceRecord } from '../models/AttendanceRecord';
import { AttendanceSession } from '../models/AttendanceSession';
import { Enrollment } from '../models/Enrollment';
import { Student } from '../models/Student';
import type { StudentDocument } from '../models/Student';
import { StudentDevice } from '../models/StudentDevice';
import { StudentPortalLoginChallenge } from '../models/StudentPortalLoginChallenge';

const LOGIN_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const STUDENT_TOKEN_TTL_SECONDS = 12 * 60 * 60;
const ENROLLMENT_NOT_FOUND_MESSAGE =
  'Enrollment number not found. Please contact your college administrator.';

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

export interface AdminStudentRecord {
  id: string;
  name: string;
  enrollmentNo: string;
  branch: string;
  semester: string;
  section: string;
  collegeName: string;
  deviceId?: string;
  registrationDate?: Date;
  lastLoginAt?: Date;
  deviceStatus: 'Registered' | 'Registration Revoked' | 'Not Registered';
  accountStatus: 'Active' | 'Deactivated';
}

interface StudentPortalClass {
  kind: string;
  isActive: boolean;
  collegeName: string;
  branch: string;
  semester: string;
  section: string;
}

export function isEligibleStudentPortalClass(
  classRecord: { kind?: string; isActive?: boolean } | null
) {
  return Boolean(
    classRecord?.isActive === true &&
    (classRecord.kind === undefined || classRecord.kind === 'CLASS')
  );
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
  const encoded = decodeBase64Url(encodedSignature);
  const signature = encoded.length === 64 ? signatureRawToDer(encoded) : encoded;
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

async function findStudentWithEligibleEnrollment(student: StudentDocument | null) {
  if (!student) {
    throw new StudentPortalError(ENROLLMENT_NOT_FOUND_MESSAGE, 404, 'ENROLLMENT_NOT_FOUND');
  }
  const enrollments = await Enrollment.find({ studentId: student._id, isActive: true })
    .select('classId')
    .populate('classId', 'kind isActive collegeName')
    .lean();
  const eligibleClass = enrollments.find((enrollment) => {
    const classRecord = enrollment.classId as unknown as {
      kind?: string;
      isActive?: boolean;
    } | null;
    return isEligibleStudentPortalClass(classRecord);
  });
  if (!eligibleClass) {
    throw new StudentPortalError(ENROLLMENT_NOT_FOUND_MESSAGE, 404, 'ENROLLMENT_NOT_FOUND');
  }
  return { student, enrollments };
}

async function findEnrolledStudent(enrollmentNo: string) {
  const normalizedEnrollmentNo = enrollmentNo.trim().toUpperCase();
  const projection = '_id enrollmentNo name branch semester section academicYear isActive';
  let student = await Student.findOne({
    enrollmentNo: normalizedEnrollmentNo,
    isActive: true,
  }).select(projection);
  if (!student) {
    const escapedEnrollmentNo = normalizedEnrollmentNo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const matches = await Student.find({
      enrollmentNo: new RegExp(`^${escapedEnrollmentNo}$`, 'i'),
      isActive: true,
    })
      .select(projection)
      .limit(2);
    if (matches.length > 1) {
      throw new StudentPortalError(
        'More than one active student has this enrollment number. Please contact your college administrator.',
        409,
        'AMBIGUOUS_ENROLLMENT'
      );
    }
    student = matches[0] || null;
  }
  return findStudentWithEligibleEnrollment(student);
}

export async function createStudentLoginChallenge(enrollmentNo: string, deviceId: string) {
  const { student } = await findEnrolledStudent(enrollmentNo);
  const activeDevice = await StudentDevice.findOne({
    studentId: student._id,
    isActive: true,
  }).select('deviceId');
  if (activeDevice && activeDevice.deviceId !== deviceId) {
    throw new StudentPortalError(
      'This student account is already registered on another device. Please contact your administrator to reset your device registration.',
      409,
      'DEVICE_ALREADY_REGISTERED'
    );
  }
  if (!activeDevice) {
    const revokedDevice = await StudentDevice.exists({ studentId: student._id, deviceId });
    if (revokedDevice) {
      throw new StudentPortalError(
        'This device registration was revoked. Register from a different device.',
        403,
        'DEVICE_REVOKED'
      );
    }
  }

  const challengeId = randomUUID();
  const challenge = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + LOGIN_CHALLENGE_TTL_MS);
  const mode = activeDevice ? 'LOGIN' : 'REGISTER';
  await StudentPortalLoginChallenge.create({
    challengeId,
    challenge,
    studentId: student._id,
    deviceId,
    mode,
    expiresAt,
  });
  return { challengeId, challenge, mode, expiresAt };
}

async function consumeStudentChallenge(
  challengeId: string,
  deviceId: string,
  mode: 'LOGIN' | 'REGISTER',
  signature: string,
  publicKey?: string
) {
  const now = new Date();
  const challenge = await StudentPortalLoginChallenge.findOne({
    challengeId,
    deviceId,
    expiresAt: { $gt: now },
  }).lean();
  if (!challenge || (challenge.mode || 'LOGIN') !== mode) {
    throw new StudentPortalError(
      'The device verification has expired. Try again.',
      401,
      'CHALLENGE_EXPIRED'
    );
  }
  const student = await Student.findOne({
    _id: challenge.studentId,
    isActive: true,
  }).select('_id enrollmentNo name branch semester section academicYear isActive');
  const eligibleStudent = await findStudentWithEligibleEnrollment(student);
  const storedDevice = mode === 'LOGIN'
    ? await StudentDevice.findOne({
        studentId: eligibleStudent.student._id,
        deviceId,
        isActive: true,
      }).select('publicKey')
    : null;
  const keyToVerify = mode === 'LOGIN' ? storedDevice?.publicKey : publicKey;
  if (!keyToVerify) {
    throw new StudentPortalError(
      mode === 'LOGIN' ? 'This device registration is no longer active.' : 'A device public key is required.',
      401,
      mode === 'LOGIN' ? 'DEVICE_REVOKED' : 'INVALID_PUBLIC_KEY'
    );
  }
  if (mode === 'REGISTER') validateStudentDevicePublicKey(keyToVerify);
  if (!verifyStudentDeviceProof(keyToVerify, challenge.challenge, signature)) {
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
  return eligibleStudent.student;
}

function createStudentAccessToken(studentId: string, deviceId: string) {
  return jwt.sign(
    { role: 'STUDENT', deviceId },
    env.JWT_SECRET,
    { subject: studentId, expiresIn: STUDENT_TOKEN_TTL_SECONDS }
  );
}

export async function authenticateStudentDevice(
  challengeId: string,
  deviceId: string,
  encodedSignature: string
) {
  const student = await consumeStudentChallenge(
    challengeId,
    deviceId,
    'LOGIN',
    encodedSignature
  );
  const device = await StudentDevice.findOneAndUpdate(
    { studentId: student._id, deviceId, isActive: true },
    { $set: { lastLoginAt: new Date() } },
    { new: true }
  ).select('_id');
  if (!device) {
    throw new StudentPortalError('This device registration is no longer active.', 401, 'DEVICE_REVOKED');
  }
  return {
    token: createStudentAccessToken(String(student._id), deviceId),
    studentId: String(student._id),
  };
}

export async function registerStudentFromDevice(
  challengeId: string,
  deviceId: string,
  publicKey: string,
  encodedSignature: string
) {
  const student = await consumeStudentChallenge(
    challengeId,
    deviceId,
    'REGISTER',
    encodedSignature,
    publicKey
  );
  try {
    const now = new Date();
    await StudentDevice.create({
      studentId: student._id,
      deviceId,
      publicKey,
      isActive: true,
      lastLoginAt: now,
    });
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 11000
    ) {
      throw new StudentPortalError(
        'This student account is already registered on another device. Please contact your administrator to reset your device registration.',
        409,
        'DEVICE_ALREADY_REGISTERED'
      );
    }
    throw error;
  }
  return {
    token: createStudentAccessToken(String(student._id), deviceId),
    studentId: String(student._id),
  };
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
  const [device, enrollments] = await Promise.all([
    StudentDevice.findOne({ studentId, isActive: true })
      .select('deviceId createdAt')
      .lean(),
    Enrollment.find({ studentId, isActive: true })
      .select('classId')
      .sort({ enrolledAt: 1 })
      .populate<{ classId: StudentPortalClass | null }>(
        'classId',
        'kind isActive collegeName branch semester section'
      )
      .lean(),
  ]);
  const classRecord = enrollments
    .map((enrollment) => enrollment.classId)
    .find((record) => isEligibleStudentPortalClass(record));
  return {
    id: String(student._id),
    name: student.name,
    enrollmentNo: student.enrollmentNo,
    branch: classRecord?.branch ?? student.branch,
    semester: classRecord?.semester ?? student.semester,
    section: classRecord?.section ?? student.section,
    academicYear: student.academicYear,
    collegeName: classRecord?.collegeName || '',
    accountStatus: 'Active',
    deviceRegistrationStatus: device ? 'Registered' : 'Not registered',
    deviceRegisteredAt: device?.createdAt,
  };
}

export async function listAdminStudents(search?: string): Promise<AdminStudentRecord[]> {
  const classes = await AcademicClass.find({
    kind: 'CLASS',
    isActive: true,
  }).select('_id collegeName branch semester section').lean();
  if (classes.length === 0) return [];

  const enrollments = await Enrollment.find({
    classId: { $in: classes.map((classRecord) => classRecord._id) },
    isActive: true,
  })
    .select('studentId classId')
    .sort({ enrolledAt: 1 })
    .lean();
  const studentIds = [...new Set(enrollments.map(({ studentId }) => String(studentId)))];
  if (studentIds.length === 0) return [];

  const studentQuery: Record<string, unknown> = {
    _id: { $in: studentIds },
  };
  const term = search?.trim();
  if (term) {
    const safeTerm = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    studentQuery.$or = [
      { name: { $regex: safeTerm, $options: 'i' } },
      { enrollmentNo: { $regex: safeTerm, $options: 'i' } },
      { branch: { $regex: safeTerm, $options: 'i' } },
      { section: { $regex: safeTerm, $options: 'i' } },
    ];
  }
  const students = await Student.find(studentQuery)
    .select('name enrollmentNo branch semester section isActive')
    .sort({ name: 1, enrollmentNo: 1 })
    .limit(500)
    .lean();
  if (students.length === 0) return [];

  const selectedIds = students.map(({ _id }) => _id);
  const selectedEnrollments = enrollments.filter(({ studentId }) =>
    selectedIds.some((id) => id.equals(studentId))
  );
  const classById = new Map(classes.map((classRecord) => [String(classRecord._id), classRecord]));
  const devices = await StudentDevice.find({ studentId: { $in: selectedIds } })
    .select('studentId deviceId isActive createdAt lastLoginAt revokedAt replacedAt')
    .sort({ createdAt: -1 })
    .lean();
  const latestDeviceByStudent = new Map<string, typeof devices[number]>();
  for (const device of devices) {
    const key = String(device.studentId);
    if (!latestDeviceByStudent.has(key)) latestDeviceByStudent.set(key, device);
  }

  return students.map((student) => {
    const enrollment = selectedEnrollments.find(
      (item) => String(item.studentId) === String(student._id)
    );
    const classRecord = enrollment ? classById.get(String(enrollment.classId)) : undefined;
    const device = latestDeviceByStudent.get(String(student._id));
    return {
      id: String(student._id),
      name: student.name,
      enrollmentNo: student.enrollmentNo,
      branch: classRecord?.branch ?? student.branch,
      semester: classRecord?.semester ?? student.semester,
      section: classRecord?.section ?? student.section,
      collegeName: classRecord?.collegeName || '',
      deviceId: device?.deviceId,
      registrationDate: device?.createdAt,
      lastLoginAt: device?.lastLoginAt,
      deviceStatus: device?.isActive
        ? 'Registered'
        : device?.revokedAt || device?.replacedAt
          ? 'Registration Revoked'
          : 'Not Registered',
      accountStatus: student.isActive ? 'Active' : 'Deactivated',
    };
  });
}

export async function getAdminStudent(studentId: string): Promise<AdminStudentRecord | null> {
  if (!Types.ObjectId.isValid(studentId)) return null;
  const student = await Student.findById(studentId)
    .select('name enrollmentNo branch semester section isActive')
    .lean();
  if (!student) return null;
  const enrollment = await Enrollment.findOne({ studentId: student._id, isActive: true })
    .select('classId')
    .sort({ enrolledAt: 1 })
    .populate<{ classId: StudentPortalClass | null }>(
      'classId',
      'kind isActive collegeName branch semester section'
    )
    .lean();
  const classRecord = enrollment?.classId;
  if (!classRecord || classRecord.kind !== 'CLASS' || !classRecord.isActive) return null;
  const device = await StudentDevice.findOne({ studentId: student._id })
    .select('deviceId isActive createdAt lastLoginAt revokedAt replacedAt')
    .sort({ createdAt: -1 })
    .lean();
  return {
    id: String(student._id),
    name: student.name,
    enrollmentNo: student.enrollmentNo,
    branch: classRecord.branch ?? student.branch,
    semester: classRecord.semester ?? student.semester,
    section: classRecord.section ?? student.section,
    collegeName: classRecord.collegeName || '',
    deviceId: device?.deviceId,
    registrationDate: device?.createdAt,
    lastLoginAt: device?.lastLoginAt,
    deviceStatus: device?.isActive
      ? 'Registered' as const
      : device?.revokedAt || device?.replacedAt
        ? 'Registration Revoked' as const
        : 'Not Registered' as const,
    accountStatus: student.isActive ? 'Active' as const : 'Deactivated' as const,
  };
}

export async function revokeStudentPortalRegistration(
  studentId: string,
  adminId: string
) {
  if (!Types.ObjectId.isValid(studentId)) {
    throw new StudentPortalError('Student was not found.', 404, 'STUDENT_NOT_FOUND');
  }
  const device = await StudentDevice.findOneAndUpdate(
    { studentId, isActive: true },
    {
      $set: {
        isActive: false,
        revokedAt: new Date(),
        revokedBy: new Types.ObjectId(adminId),
        replacedAt: new Date(),
      },
    },
    { new: true }
  ).select('deviceId');
  if (!device) {
    throw new StudentPortalError(
      'This student has no active device registration.',
      404,
      'DEVICE_NOT_FOUND'
    );
  }
  return { studentId, deviceId: device.deviceId };
}

interface EligibleSession {
  sessionId: string;
  classId: Types.ObjectId;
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
    geofencing?: {
      enabled: boolean;
      shape?: 'CIRCLE' | 'POLYGON';
      points?: Array<{ latitude: number; longitude: number }>;
      radius?: number;
    };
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
    .select('sessionId classId subjectId subjectName lectureNumber academicYear startedAt endedAt status enrolledStudentIds')
    .populate('classId', 'kind branch semester section geofencing')
    .populate('subjectId', 'name')
    .sort({ startedAt: -1, sessionId: -1 })
    .lean();

  return sessions.flatMap((session) => {
    const classInfo = session.classId as unknown as EligibleSession['class'] | null;
    const subjectInfo = session.subjectId as unknown as EligibleSession['subject'] | null;
    const subjectName = session.subjectName || subjectInfo?.name;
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
      !subjectName ||
      (classInfo.kind && classInfo.kind !== 'CLASS') ||
      (!enrolledInSnapshot && !enrolledInLegacyClass)
    ) {
      return [];
    }
    return [{
      ...session,
      classId: classObjectId,
      class: classInfo,
      subject: { name: subjectName },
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
    geofenceShape: session.class.geofencing?.enabled
      ? session.class.geofencing.shape ??
        (session.class.geofencing.points ? 'POLYGON' : 'CIRCLE')
      : undefined,
    geofenceRadius: session.class.geofencing?.enabled &&
      session.class.geofencing.shape !== 'POLYGON' &&
      !session.class.geofencing.points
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
