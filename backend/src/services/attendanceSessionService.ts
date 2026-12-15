import { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'crypto';
import mongoose, { HydratedDocument, Types } from 'mongoose';
import { env } from '../config/env';
import { AcademicClass, AcademicClassFields } from '../models/AcademicClass';
import { AttendanceQrCodeUse } from '../models/AttendanceQrCodeUse';
import { AttendanceRecord } from '../models/AttendanceRecord';
import { AttendanceSession, AttendanceSessionFields } from '../models/AttendanceSession';
import { AuditLog } from '../models/AuditLog';
import { Enrollment } from '../models/Enrollment';
import { Student } from '../models/Student';
import { Subject, SubjectFields } from '../models/Subject';
import { User, UserFields } from '../models/User';
import { classifyAttendanceConflict } from './attendanceConflict';
import { hashAttendanceDeviceId } from './attendanceDeviceIdentity';
import {
  calculateDistanceMeters,
  GeofenceBoundary,
  GeofencePoint,
  isValidGeofencePolygon,
  isLocationWithinGeofence,
  MAX_GEOFENCE_RADIUS_METERS,
  MIN_GEOFENCE_RADIUS_METERS,
  StudentLocationInput,
  validateLocationInput,
} from './geofencingService';

type PopulatedClass = Pick<
  AcademicClassFields,
  'kind' | 'eventName' | 'collegeName' | 'branch' | 'semester' | 'section' | 'academicYear'
> & { _id: Types.ObjectId };
type PopulatedSubject = Pick<SubjectFields, 'name' | 'code'> & {
  _id: Types.ObjectId;
};
type PopulatedTeacher = Pick<UserFields, 'name'> & { _id: Types.ObjectId };

const QR_CODE_BATCH_SECONDS = 20;
const QR_CODE_MAX_AGE_MS = 10_000;
const QR_CHECKIN_PROOF_TTL_MS = 5 * 60_000;
const ATTENDANCE_CODE_GENERATION_ATTEMPTS = 10;

export class AttendanceWorkflowError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
    readonly code: string,
    readonly details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'AttendanceWorkflowError';
  }
}

function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function tokenMatches(token: string, hash: string) {
  const expected = Buffer.from(hash, 'hex');
  const actual = Buffer.from(hashToken(token), 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function createStudentAttendanceUrl(
  appOrigin: string,
  sessionId: string,
  publicToken: string
) {
  const url = new URL(`/attendance/${encodeURIComponent(sessionId)}`, appOrigin);
  url.searchParams.set('token', publicToken);
  return url.toString();
}

function studentAttendanceUrl(sessionId: string, publicToken: string) {
  const appOrigin = env.CLIENT_ORIGIN.split(',')[0].trim();
  return createStudentAttendanceUrl(appOrigin, sessionId, publicToken);
}

function signValue(value: string) {
  return createHmac('sha256', env.JWT_SECRET).update(value).digest('base64url');
}

export function createQrCode(sessionId: string, publicTokenHash: string, timestamp: number) {
  const signature = signValue(`attendance-qr:v1:${sessionId}:${publicTokenHash}:${timestamp}`);
  return `${timestamp}.${signature}`;
}

export function validateQrCode(
  sessionId: string,
  publicTokenHash: string,
  qrCode: string
) {
  const [timestampText, signature, extra] = qrCode.split('.');
  const timestamp = Number(timestampText);
  const nowMs = Date.now();
  if (
    extra !== undefined ||
    !Number.isSafeInteger(timestamp) ||
    !/^[A-Za-z0-9_-]{43}$/.test(signature || '') ||
    timestamp > nowMs + 1_000 ||
    nowMs - timestamp > QR_CODE_MAX_AGE_MS
  ) {
    throw new AttendanceWorkflowError(
      'This QR code has expired. Scan the current code on the teacher screen.',
      410,
      'QR_EXPIRED'
    );
  }
  const expected = Buffer.from(
    signValue(`attendance-qr:v1:${sessionId}:${publicTokenHash}:${timestamp}`),
    'base64url'
  );
  const actual = Buffer.from(signature, 'base64url');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new AttendanceWorkflowError('This attendance QR code is invalid.', 403, 'QR_CODE_INVALID');
  }
  return timestamp;
}

export function canReuseQrCodeUse(consumedDeviceHash: string | undefined, deviceHash: string) {
  return consumedDeviceHash === deviceHash;
}

async function consumeQrCode(sessionId: string, timestamp: number, deviceId: string) {
  const deviceHash = hashAttendanceDeviceId(deviceId);
  try {
    await AttendanceQrCodeUse.create({
      sessionId,
      timestamp,
      deviceIdHash: deviceHash,
      expiresAt: new Date(timestamp + QR_CODE_MAX_AGE_MS + 1_000),
    });
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 11000
    ) {
      const previousUse = await AttendanceQrCodeUse.findOne({ sessionId, timestamp })
        .select('deviceIdHash')
        .lean();
      if (canReuseQrCodeUse(previousUse?.deviceIdHash, deviceHash)) return;
      throw new AttendanceWorkflowError(
        'This QR code or link has already been opened. Scan the current code again.',
        410,
        'QR_CODE_ALREADY_USED'
      );
    }
    throw error;
  }
}

function createQrCheckinProof(sessionId: string) {
  const expiresAt = Date.now() + QR_CHECKIN_PROOF_TTL_MS;
  const signature = signValue(`attendance-proof:v1:${sessionId}:${expiresAt}`);
  return `${expiresAt}.${signature}`;
}

function validateQrCheckinProof(sessionId: string, proof: string) {
  const [expiresAtText, signature, extra] = proof.split('.');
  const expiresAt = Number(expiresAtText);
  const expected = Buffer.from(
    signValue(`attendance-proof:v1:${sessionId}:${expiresAt}`),
    'base64url'
  );
  const actual = Buffer.from(signature || '', 'base64url');
  if (
    extra !== undefined ||
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= Date.now() ||
    actual.length !== expected.length ||
    !timingSafeEqual(actual, expected)
  ) {
    throw new AttendanceWorkflowError(
      'The QR check-in expired. Scan the current code on the teacher screen again.',
      410,
      'QR_EXPIRED'
    );
  }
}

function activeSessionError() {
  return new AttendanceWorkflowError(
    'This attendance session is no longer active.',
    410,
    'SESSION_CLOSED'
  );
}

type GeofencingConfiguration = {
  enabled?: boolean;
  shape?: 'CIRCLE' | 'POLYGON';
  latitude?: number;
  longitude?: number;
  points?: GeofencePoint[];
  radius?: number;
};

function createGeofenceBoundary(geofencing: GeofencingConfiguration): GeofenceBoundary {
  const shape = geofencing.shape ?? (geofencing.points ? 'POLYGON' : 'CIRCLE');
  if (shape === 'POLYGON') {
    if (!geofencing.points || !isValidGeofencePolygon(geofencing.points)) {
      throw new AttendanceWorkflowError(
        'Class geofencing polygon is invalid. Attendance cannot be marked.',
        500,
        'INVALID_CLASS_LOCATION'
      );
    }
    return { shape, points: geofencing.points };
  }

  const { latitude, longitude, radius } = geofencing;
  if (
    typeof latitude !== 'number' ||
    !Number.isFinite(latitude) ||
    latitude < -90 ||
    latitude > 90 ||
    typeof longitude !== 'number' ||
    !Number.isFinite(longitude) ||
    longitude < -180 ||
    longitude > 180 ||
    typeof radius !== 'number' ||
    !Number.isFinite(radius) ||
    radius < MIN_GEOFENCE_RADIUS_METERS ||
    radius > MAX_GEOFENCE_RADIUS_METERS
  ) {
    throw new AttendanceWorkflowError(
      'Class geofencing configuration is invalid. Attendance cannot be marked.',
      500,
      'INVALID_CLASS_LOCATION'
    );
  }
  return { shape, latitude, longitude, radius };
}

async function resolveGeofenceBoundary(
  classId: Types.ObjectId,
  studentId: Types.ObjectId,
  geofencing: GeofencingConfiguration | undefined
) {
  if (!geofencing?.enabled) return null;
  try {
    return createGeofenceBoundary(geofencing);
  } catch (error) {
    if (
      !(error instanceof AttendanceWorkflowError) ||
      error.code !== 'INVALID_CLASS_LOCATION'
    ) {
      throw error;
    }
    await AuditLog.create({
      actorId: studentId,
      action: 'LOCATION_VERIFICATION_FAILED',
      entityType: 'AttendanceSession',
      entityId: String(classId),
      reason: 'INVALID_CLASS_LOCATION',
      details: { enabled: true },
    });
    throw error;
  }
}

export async function verifyGeofence(
  classId: Types.ObjectId,
  studentId: Types.ObjectId,
  location?: StudentLocationInput
) {
  const classRecord = await AcademicClass.findById(classId).select('geofencing').lean();
  const boundary = await resolveGeofenceBoundary(
    classId,
    studentId,
    classRecord?.geofencing
  );
  if (!boundary) {
    return { enabled: false, verified: true, verifiedAt: new Date(), distanceInMeters: undefined, accuracyInMeters: undefined };
  }
  if (!location) {
    throw new AttendanceWorkflowError('Current GPS location is required.', 400, 'LOCATION_REQUIRED');
  }
  const validationFailure = validateLocationInput(
    location,
    env.GPS_LOCATION_MAX_AGE_MS,
    env.MAX_GPS_ACCURACY_METERS
  );
  if (validationFailure) {
    await AuditLog.create({
      actorId: studentId,
      action: 'LOCATION_VERIFICATION_FAILED',
      entityType: 'AttendanceSession',
      entityId: String(classId),
      reason: validationFailure,
      details: { accuracyInMeters: location.accuracy },
    });
    const messages: Record<string, string> = {
      INVALID_LOCATION: 'The submitted GPS coordinates are invalid.',
      INVALID_LOCATION_ACCURACY: 'The reported GPS accuracy is invalid.',
      INVALID_LOCATION_TIMESTAMP: 'The GPS location timestamp is invalid.',
      STALE_LOCATION: 'Your GPS location is stale. Please retry location access.',
      POOR_GPS_ACCURACY: 'Your GPS accuracy is insufficient. Please move to an open area and retry.',
    };
    throw new AttendanceWorkflowError(messages[validationFailure], 400, validationFailure);
  }
  const isInsideBoundary = isLocationWithinGeofence(location, boundary);
  const distance = boundary.shape === 'CIRCLE'
    ? calculateDistanceMeters(
        boundary.latitude,
        boundary.longitude,
        location.latitude,
        location.longitude
      )
    : undefined;
  if (!isInsideBoundary) {
    await AuditLog.create({
      actorId: studentId,
      action: 'LOCATION_VERIFICATION_FAILED',
      entityType: 'AttendanceSession',
      entityId: String(classId),
      reason: 'OUTSIDE_GEOFENCE',
      details: {
        ...(distance !== undefined ? { distanceInMeters: Math.round(distance * 10) / 10 } : {}),
        shape: boundary.shape,
        accuracyInMeters: location.accuracy,
      },
    });
    throw new AttendanceWorkflowError(
      'You are outside the allowed attendance location.',
      403,
      'OUTSIDE_GEOFENCE',
      {
        ...(distance !== undefined ? { distanceInMeters: Math.round(distance * 10) / 10 } : {}),
        ...(boundary.shape === 'CIRCLE' ? { radiusInMeters: boundary.radius } : {}),
        shape: boundary.shape,
      }
    );
  }
  return {
    enabled: true,
    verified: true,
    distanceInMeters: distance !== undefined ? Math.round(distance * 10) / 10 : undefined,
    accuracyInMeters: location.accuracy,
    verifiedAt: new Date(),
  };
}

function populatedField(value: unknown, key: string) {
  if (typeof value !== 'object' || value === null || !(key in value)) return undefined;
  return (value as Record<string, unknown>)[key];
}

async function getActiveSession(sessionId: string, publicToken?: string) {
  const session = await AttendanceSession.findOne({ sessionId })
    .select('+publicTokenHash +blePayload')
    .exec();
  if (!session) {
    throw new AttendanceWorkflowError('Attendance session not found.', 404, 'NOT_FOUND');
  }
  if (publicToken && !tokenMatches(publicToken, session.publicTokenHash)) {
    throw new AttendanceWorkflowError('Attendance link is invalid.', 403, 'INVALID_LINK');
  }
  if (
    session.status !== 'ACTIVE' ||
    session.expiresAt.getTime() <= Date.now()
  ) {
    throw activeSessionError();
  }
  return session;
}

async function findEnrolledStudent(classId: Types.ObjectId, enrollmentNo: string) {
  const classRecord = await AcademicClass.findById(classId)
    .select('kind participantIdentifierLabel')
    .lean();
  if (!classRecord) {
    throw new AttendanceWorkflowError('The selected class or event is unavailable.', 404, 'CLASS_NOT_FOUND');
  }
  if (classRecord.kind === 'EVENT') {
    const identifierKey = enrollmentNo.trim().toLowerCase();
    const enrollment = await Enrollment.findOne({
      classId,
      participantIdentifierKey: identifierKey,
      isActive: true,
    }).lean();
    if (!enrollment?.participantIdentifier) {
      throw new AttendanceWorkflowError(
        `Invalid ${classRecord.participantIdentifierLabel || 'participant identifier'}.`,
        404,
        'INVALID_ENROLLMENT'
      );
    }
    const student = await Student.findOne({ _id: enrollment.studentId, isActive: true }).lean();
    if (!student) {
      throw new AttendanceWorkflowError(
        'This participant is not registered in the selected event.',
        403,
        'WRONG_CLASS'
      );
    }
    return {
      ...student,
      enrollmentNo: enrollment.participantIdentifier,
      rollNumber: enrollment.participantIdentifier,
    };
  }

  const student = await Student.findOne({
    enrollmentNo: enrollmentNo.trim().toUpperCase(),
    isActive: true,
  }).lean();
  if (!student) {
    throw new AttendanceWorkflowError(
      'Invalid enrollment number. Please enter your registered enrollment number.',
      404,
      'INVALID_ENROLLMENT'
    );
  }
  const enrollment = await Enrollment.findOne({
    classId,
    studentId: student._id,
    isActive: true,
  }).lean();
  if (!enrollment) {
    throw new AttendanceWorkflowError(
      'This student is not registered in the selected class.',
      403,
      'WRONG_CLASS'
    );
  }
  return student;
}

export async function createAttendanceSession(input: {
  classId: string;
  subjectId?: string;
  subjectName?: string;
  lectureNumber: number;
  durationMinutes?: number;
  durationSeconds?: number;
}, teacherId: string) {
  if (!Types.ObjectId.isValid(input.classId)) {
    throw new AttendanceWorkflowError('Select a valid class.', 400, 'INVALID_INPUT');
  }
  const teacherObjectId = new Types.ObjectId(teacherId);
  const classRecord = await AcademicClass.findOne({
    _id: input.classId,
    isActive: true,
  });
  if (!classRecord) {
    throw new AttendanceWorkflowError(
      'Class not found.',
      404,
      'CLASS_NOT_FOUND'
    );
  }

  let subjectId = input.subjectId;
  let sessionSubjectName = input.subjectName?.trim();
  let subject: { _id: Types.ObjectId; name: string } | null = null;
  if (subjectId) {
    if (!Types.ObjectId.isValid(subjectId)) {
      throw new AttendanceWorkflowError('Select a valid subject.', 400, 'INVALID_INPUT');
    }
    if (!classRecord.subjectIds.some((id) => id.equals(subjectId))) {
      throw new AttendanceWorkflowError(
        'This subject is not assigned to the selected class.',
        403,
        'SUBJECT_NOT_ASSIGNED'
      );
    }
    subject = await Subject.findOne({
      _id: subjectId,
      isActive: true,
      branch: classRecord.branch,
      semester: classRecord.semester,
      academicYear: classRecord.academicYear,
    }).select('_id name').lean();
    if (!subject) {
      throw new AttendanceWorkflowError('Subject is unavailable for this class.', 404, 'SUBJECT_NOT_FOUND');
    }
    sessionSubjectName ||= subject.name;
  } else if (!sessionSubjectName) {
    if (classRecord.subjectIds.length === 1) {
      subjectId = String(classRecord.subjectIds[0]);
    } else if (classRecord.subjectIds.length > 1) {
      throw new AttendanceWorkflowError('Select a subject for this class.', 400, 'SUBJECT_REQUIRED');
    } else {
      const defaultSubject = await Subject.findOneAndUpdate(
        {
          code: 'GENERAL',
          branch: classRecord.branch,
          semester: classRecord.semester,
          academicYear: classRecord.academicYear,
        },
        {
          $set: { isActive: true },
          $setOnInsert: {
            name: 'General Attendance',
            type: 'THEORY',
            weeklyLectures: 1,
            createdBy: teacherObjectId,
          },
        },
        { new: true, upsert: true }
      );
      classRecord.subjectIds.push(defaultSubject._id);
      await classRecord.save();
      subjectId = String(defaultSubject._id);
    }
    if (!subjectId || !Types.ObjectId.isValid(subjectId)) {
      throw new AttendanceWorkflowError('Select a valid subject.', 400, 'INVALID_INPUT');
    }
    subject = await Subject.findOne({
      _id: subjectId,
      isActive: true,
      branch: classRecord.branch,
      semester: classRecord.semester,
      academicYear: classRecord.academicYear,
    }).select('_id name').lean();
    if (!subject) {
      throw new AttendanceWorkflowError('Subject is unavailable for this class.', 404, 'SUBJECT_NOT_FOUND');
    }
    sessionSubjectName = subject.name;
  }
  if (!sessionSubjectName) {
    throw new AttendanceWorkflowError('Enter a subject name.', 400, 'SUBJECT_REQUIRED');
  }
  const attendanceSubjectName = sessionSubjectName;
  const durationSeconds = input.durationSeconds ??
    (input.durationMinutes === undefined ? undefined : input.durationMinutes * 60);
  if (
    durationSeconds === undefined ||
    !Number.isInteger(durationSeconds) ||
    durationSeconds < 10 ||
    durationSeconds > 7200
  ) {
    throw new AttendanceWorkflowError('Select a valid attendance duration.', 400, 'INVALID_INPUT');
  }
  const enrollments = await Enrollment.find({
    classId: classRecord._id,
    isActive: true,
  }).select('studentId').lean();
  const enrolledStudentIds = enrollments.map((enrollment) => enrollment.studentId);
  if (enrolledStudentIds.length === 0) {
    throw new AttendanceWorkflowError('Add students to this class before starting attendance.', 409, 'EMPTY_CLASS');
  }

  const now = new Date();
  const expiredSessions = await AttendanceSession.find(
    {
      teacherId: teacherObjectId,
      classId: classRecord._id,
      status: 'ACTIVE',
      expiresAt: { $lte: now },
    }
  ).select('sessionId');
  for (const expiredSession of expiredSessions) {
    await closeSession(expiredSession.sessionId, teacherId, true);
  }
  const alreadyActive = await AttendanceSession.exists({
    teacherId: teacherObjectId,
    classId: classRecord._id,
    status: 'ACTIVE',
    expiresAt: { $gt: now },
  });
  if (alreadyActive) {
    throw new AttendanceWorkflowError(
      'End the active attendance session for this class before starting another.',
      409,
      'SESSION_ALREADY_ACTIVE'
    );
  }

  const sessionId = randomUUID();
  const publicToken = randomBytes(32).toString('base64url');
  const blePayload = randomBytes(10).toString('base64url');
  const expiresAt = new Date(now.getTime() + durationSeconds * 1000);
  let session: HydratedDocument<AttendanceSessionFields> | null = null;
  for (let attempt = 0; attempt < ATTENDANCE_CODE_GENERATION_ATTEMPTS; attempt += 1) {
    const attendanceCode = classRecord.kind === 'CLASS'
      ? String(randomInt(0, 10_000)).padStart(4, '0')
      : undefined;
    if (
      attendanceCode &&
      await AttendanceSession.exists({ attendanceCode, status: 'ACTIVE' })
    ) {
      continue;
    }
    try {
      session = await AttendanceSession.create({
        sessionId,
        publicToken,
        publicTokenHash: hashToken(publicToken),
        ...(attendanceCode ? { attendanceCode } : {}),
        blePayload,
        classId: classRecord._id,
        ...(subject ? { subjectId: subject._id } : {}),
        subjectName: attendanceSubjectName,
        teacherId: teacherObjectId,
        enrolledStudentIds,
        academicYear: classRecord.academicYear,
        lectureNumber: input.lectureNumber,
        startedAt: now,
        expiresAt,
        status: 'ACTIVE',
        broadcasterStatus: 'PENDING',
      });
      break;
    } catch (error) {
      if (
        attendanceCode &&
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 11000
      ) {
        continue;
      }
      throw error;
    }
  }
  if (!session) {
    throw new AttendanceWorkflowError(
      'Unable to allocate a unique attendance code. Please try starting the session again.',
      503,
      'ATTENDANCE_CODE_UNAVAILABLE'
    );
  }
  const attendanceUrl = studentAttendanceUrl(sessionId, publicToken);
  return {
    sessionId: session.sessionId,
    classId: String(classRecord._id),
    subjectId: subject ? String(subject._id) : undefined,
    subjectName: attendanceSubjectName,
    lectureNumber: session.lectureNumber,
    startedAt: session.startedAt,
    expiresAt: session.expiresAt,
    status: session.status,
    broadcasterStatus: session.broadcasterStatus,
    attendanceCode: session.attendanceCode,
    attendanceUrl,
  };
}

export async function getActiveSessionsForTeacher(teacherId: string) {
  const now = new Date();
  const sessions = await AttendanceSession.find({
    teacherId: new Types.ObjectId(teacherId),
    status: 'ACTIVE',
    expiresAt: { $gt: now },
  })
    .populate<{ classId: PopulatedClass | null }>(
      'classId',
      'kind eventName collegeName branch semester section academicYear'
    )
    .populate<{ subjectId: PopulatedSubject | null }>('subjectId', 'name code')
    .select('+publicToken +attendanceCode')
    .sort({ startedAt: -1 })
    .lean();
  return sessions.map((session) => ({
    id: session.sessionId,
    classId: session.classId ? String(session.classId._id) : '',
    className: session.classId
      ? session.classId.kind === 'EVENT'
        ? session.classId.eventName || 'Event'
        : `${session.classId.branch} · Semester ${session.classId.semester} · Section ${session.classId.section}`
      : 'Class',
    subjectName: session.subjectName || session.subjectId?.name || 'Subject',
    startedAt: session.startedAt,
    expiresAt: session.expiresAt,
    lectureNumber: session.lectureNumber,
    broadcasterStatus: session.broadcasterStatus,
    attendanceCode: session.attendanceCode,
    attendanceUrl: studentAttendanceUrl(session.sessionId, session.publicToken),
  }));
}

export async function getAttendanceQrCodes(sessionId: string, teacherId: string) {
  const session = await AttendanceSession.findOne({
    sessionId,
    teacherId: new Types.ObjectId(teacherId),
  }).select('+publicToken +publicTokenHash').lean();
  if (!session) {
    throw new AttendanceWorkflowError('Attendance session not found.', 404, 'NOT_FOUND');
  }
  if (session.status !== 'ACTIVE' || session.expiresAt.getTime() <= Date.now()) {
    throw activeSessionError();
  }
  const serverTime = new Date();
  const firstTimestamp = Math.floor(serverTime.getTime() / 1000) * 1000;
  return {
    serverTime: serverTime.toISOString(),
    attendanceUrl: studentAttendanceUrl(sessionId, session.publicToken),
    codes: Array.from({ length: QR_CODE_BATCH_SECONDS }, (_value, index) => {
      const timestamp = firstTimestamp + index * 1000;
      return {
        timestamp,
        code: createQrCode(sessionId, session.publicTokenHash, timestamp),
      };
    }),
  };
}

export async function getBroadcasterConfig(sessionId: string, teacherId: string) {
  const session = await AttendanceSession.findOne({
    sessionId,
    teacherId: new Types.ObjectId(teacherId),
  }).select('+blePayload');
  if (!session) {
    throw new AttendanceWorkflowError('Attendance session not found.', 404, 'NOT_FOUND');
  }
  if (session.status !== 'ACTIVE' || session.expiresAt.getTime() <= Date.now()) {
    throw activeSessionError();
  }
  return {
    serviceUuid: env.BLE_SERVICE_UUID,
    blePayloadBase64: Buffer.from(session.blePayload, 'base64url').toString('base64'),
    expiresAt: session.expiresAt,
  };
}

export async function setBroadcasterStatus(
  sessionId: string,
  teacherId: string,
  status: 'BROADCASTING' | 'STOPPED' | 'UNAVAILABLE'
) {
  const query: Record<string, unknown> = {
    sessionId,
    teacherId: new Types.ObjectId(teacherId),
  };
  if (status !== 'STOPPED') {
    query.status = 'ACTIVE';
    query.expiresAt = { $gt: new Date() };
  }
  const session = await AttendanceSession.findOne(query);
  if (!session) throw activeSessionError();
  session.broadcasterStatus = status;
  await session.save();
  return { sessionId, broadcasterStatus: status };
}

export async function getPublicSession(
  sessionId: string,
  publicToken: string,
  qrCode: string,
  deviceId: string
) {
  const session = await getActiveSession(sessionId, publicToken);
  let timestamp = validateQrCode(sessionId, session.publicTokenHash, qrCode);
  const existingDeviceRecord = await AttendanceRecord.findOne({
    sessionId,
    deviceId,
  }).select('studentId status markedAt').lean();
  console.info('[AttendanceDevice]', {
    sessionId,
    deviceHash: hashAttendanceDeviceId(deviceId),
    existingRecord: Boolean(existingDeviceRecord),
    decision: existingDeviceRecord ? 'blocked_existing_record' : 'eligible',
  });
  timestamp = validateQrCode(sessionId, session.publicTokenHash, qrCode);
  const [classRecord, subject, teacher] = await Promise.all([
    AcademicClass.findById(session.classId)
      .select('kind eventName eventDescription eventDate venue participantIdentifierLabel collegeName branch semester section geofencing')
      .lean(),
    session.subjectId
      ? Subject.findById(session.subjectId).select('name code').lean()
      : Promise.resolve(null),
    User.findById(session.teacherId).select('name').lean(),
  ]);
  if (!classRecord || !teacher) {
    throw new AttendanceWorkflowError('Session details are unavailable.', 404, 'SESSION_DETAILS_NOT_FOUND');
  }
  if (existingDeviceRecord) {
    return {
      checkinProof: createQrCheckinProof(sessionId),
      alreadyMarked: false,
      already_marked: false,
      deviceAlreadyUsed: true,
      attendance: {
        status: existingDeviceRecord.status,
        markedAt: existingDeviceRecord.markedAt,
      },
      sessionId,
      collegeName: classRecord.collegeName,
      kind: classRecord.kind || 'CLASS',
      eventName: classRecord.eventName,
      eventDescription: classRecord.eventDescription,
      eventDate: classRecord.eventDate,
      venue: classRecord.venue,
      participantIdentifierLabel: classRecord.participantIdentifierLabel,
      branch: classRecord.branch,
      semester: classRecord.semester,
      section: classRecord.section,
      subjectName: session.subjectName || subject?.name || 'Subject',
      teacherName: teacher.name,
      startedAt: session.startedAt,
      expiresAt: session.expiresAt,
      broadcasterStatus: session.broadcasterStatus,
      geofencing: {
        enabled: Boolean(classRecord.geofencing?.enabled),
        shape: classRecord.geofencing?.shape ??
          (classRecord.geofencing?.points ? 'POLYGON' : 'CIRCLE'),
        radius: classRecord.geofencing?.radius ?? 50,
      },
    };
  }
  await consumeQrCode(sessionId, timestamp, deviceId);
  return {
    alreadyMarked: false,
    already_marked: false,
    deviceAlreadyUsed: false,
    attendance: undefined,
    checkinProof: createQrCheckinProof(sessionId),
    sessionId,
    collegeName: classRecord.collegeName,
    kind: classRecord.kind || 'CLASS',
    eventName: classRecord.eventName,
    eventDescription: classRecord.eventDescription,
    eventDate: classRecord.eventDate,
    venue: classRecord.venue,
    participantIdentifierLabel: classRecord.participantIdentifierLabel,
    branch: classRecord.branch,
    semester: classRecord.semester,
    section: classRecord.section,
    subjectName: session.subjectName || subject?.name || 'Subject',
    teacherName: teacher.name,
    startedAt: session.startedAt,
    expiresAt: session.expiresAt,
    broadcasterStatus: session.broadcasterStatus,
    geofencing: {
      enabled: Boolean(classRecord.geofencing?.enabled),
      shape: classRecord.geofencing?.shape ??
        (classRecord.geofencing?.points ? 'POLYGON' : 'CIRCLE'),
      radius: classRecord.geofencing?.radius ?? 50,
    },
  };
}

export async function verifyStudentForSession(
  sessionId: string,
  publicToken: string,
  checkinProof: string,
  enrollmentNo: string,
  deviceId: string
) {
  const session = await getActiveSession(sessionId, publicToken);
  validateQrCheckinProof(sessionId, checkinProof);
  const student = await findEnrolledStudent(session.classId, enrollmentNo);
  const existingDeviceRecord = await AttendanceRecord.findOne({
    sessionId,
    deviceId,
  }).select('studentId status markedAt').lean();
  if (existingDeviceRecord) {
    const conflict = classifyAttendanceConflict(
      null,
      {
        studentId: String(existingDeviceRecord.studentId),
        status: existingDeviceRecord.status,
        markedAt: existingDeviceRecord.markedAt,
      },
      String(student._id)
    );
    if (conflict?.kind === 'DEVICE_ALREADY_USED') {
      console.info('[AttendanceDevice]', {
        sessionId,
        deviceHash: hashAttendanceDeviceId(deviceId),
        existingRecord: true,
        decision: 'rejected_different_student',
      });
      throw new AttendanceWorkflowError(
        'This browser identity has already been used to mark attendance for another student in this session.',
        409,
        'DEVICE_ALREADY_USED'
      );
    }
    console.info('[AttendanceDevice]', {
      sessionId,
      deviceHash: hashAttendanceDeviceId(deviceId),
      existingRecord: true,
      decision: 'already_marked_same_student',
    });
    throw new AttendanceWorkflowError(
      'Your attendance has already been recorded for this session.',
      409,
      'STUDENT_ALREADY_MARKED',
      {
        attendance: {
          status: existingDeviceRecord.status,
          markedAt: existingDeviceRecord.markedAt,
        },
      }
    );
  }
  const existing = await AttendanceRecord.findOne({
    sessionId,
    studentId: student._id,
  }).select('status markedAt').lean();
  if (existing) {
    console.info('[AttendanceDevice]', {
      sessionId,
      deviceHash: hashAttendanceDeviceId(deviceId),
      existingRecord: true,
      decision: 'already_marked_student',
    });
    throw new AttendanceWorkflowError(
      'Your attendance has already been recorded for this session.',
      409,
      'STUDENT_ALREADY_MARKED',
      {
        attendance: {
          status: existing.status,
          markedAt: existing.markedAt,
        },
      }
    );
  }
  console.info('[AttendanceDevice]', {
    sessionId,
    deviceHash: hashAttendanceDeviceId(deviceId),
    existingRecord: false,
    decision: 'eligible',
  });
  return {
    studentId: String(student._id),
    name: student.name,
    enrollmentNo: student.enrollmentNo,
    rollNumber: student.rollNumber,
    sessionId,
  };
}

export async function verifyStudentLocation(input: {
  sessionId: string;
  publicToken: string;
  checkinProof: string;
  enrollmentNo: string;
  deviceId: string;
  location: StudentLocationInput;
}) {
  const session = await getActiveSession(input.sessionId, input.publicToken);
  validateQrCheckinProof(input.sessionId, input.checkinProof);
  const student = await findEnrolledStudent(session.classId, input.enrollmentNo);
  const trustedDeviceRecord = await AttendanceRecord.findOne({
    sessionId: input.sessionId,
    studentId: student._id,
  }).select('_id').lean();
  if (trustedDeviceRecord) {
    throw new AttendanceWorkflowError(
      'Your attendance has already been recorded for this session.',
      409,
      'STUDENT_ALREADY_MARKED'
    );
  }
  return verifyGeofence(session.classId, student._id, input.location);
}

export async function markPresentWithBluetooth(input: {
  sessionId: string;
  publicToken: string;
  enrollmentNo: string;
  deviceId: string;
  blePayloadBase64: string;
  rssi: number;
  location?: StudentLocationInput;
}) {
  const session = await getActiveSession(input.sessionId, input.publicToken);
  if (session.broadcasterStatus !== 'BROADCASTING') {
    throw new AttendanceWorkflowError(
      'The teacher Bluetooth broadcaster is not active.',
      409,
      'BROADCASTER_NOT_ACTIVE'
    );
  }
  let actualPayload: Buffer;
  let expectedPayload: Buffer;
  try {
    actualPayload = Buffer.from(input.blePayloadBase64, 'base64url');
    expectedPayload = Buffer.from(session.blePayload, 'base64url');
  } catch {
    throw new AttendanceWorkflowError('Bluetooth verification failed.', 403, 'BLE_INVALID');
  }
  if (
    actualPayload.length !== expectedPayload.length ||
    !timingSafeEqual(actualPayload, expectedPayload)
  ) {
    throw new AttendanceWorkflowError('Teacher Bluetooth signal not found.', 403, 'BLE_INVALID');
  }
  if (input.rssi < env.DEFAULT_RSSI_THRESHOLD) {
    throw new AttendanceWorkflowError(
      'Teacher Bluetooth signal is outside the configured range.',
      403,
      'BLE_OUT_OF_RANGE'
    );
  }
  const student = await findEnrolledStudent(session.classId, input.enrollmentNo);
  const locationVerification = await verifyGeofence(session.classId, student._id, input.location);
  const dbSession = await mongoose.startSession();
  let recordId: Types.ObjectId | null = null;
  try {
    await dbSession.withTransaction(async () => {
      const existingStudentRecord = await AttendanceRecord.findOne({
        sessionId: input.sessionId,
        studentId: student._id,
      })
        .select('status markedAt')
        .session(dbSession)
        .lean();
      if (existingStudentRecord) {
        console.info('[AttendanceDevice]', {
          sessionId: input.sessionId,
          deviceHash: hashAttendanceDeviceId(input.deviceId),
          existingRecord: true,
          decision: 'already_marked_student',
        });
        throw new AttendanceWorkflowError(
          'Your attendance has already been recorded for this session.',
          409,
          'STUDENT_ALREADY_MARKED',
          {
            attendance: {
              status: existingStudentRecord.status,
              markedAt: existingStudentRecord.markedAt,
            },
          }
        );
      }

      const existingDeviceRecord = await AttendanceRecord.findOne({
        sessionId: input.sessionId,
        deviceId: input.deviceId.trim(),
      })
        .select('studentId')
        .session(dbSession)
        .lean();
      const deviceConflict = classifyAttendanceConflict(
        null,
        existingDeviceRecord
          ? {
              studentId: String(existingDeviceRecord.studentId),
              status: existingDeviceRecord.status,
            }
          : null,
        String(student._id)
      );
      if (deviceConflict?.kind === 'DEVICE_ALREADY_USED') {
        console.info('[AttendanceDevice]', {
          sessionId: input.sessionId,
          deviceHash: hashAttendanceDeviceId(input.deviceId),
          existingRecord: true,
          decision: 'rejected_different_student',
        });
        throw new AttendanceWorkflowError(
          'This browser identity has already been used to mark attendance for another student in this session.',
          409,
          'DEVICE_ALREADY_USED'
        );
      }

      const currentSession = await AttendanceSession.findOneAndUpdate(
        {
          _id: session._id,
          status: 'ACTIVE',
          broadcasterStatus: 'BROADCASTING',
          expiresAt: { $gt: new Date() },
        },
        { $inc: { attendanceRevision: 1, presentCount: 1 } },
        { new: true, session: dbSession }
      );
      if (!currentSession) throw activeSessionError();
      const [record] = await AttendanceRecord.create(
        [
          {
            sessionId: input.sessionId,
            studentId: student._id,
            deviceId: input.deviceId.trim(),
            rollNumber: student.rollNumber,
            enrollmentNo: student.enrollmentNo,
            studentName: student.name,
            status: 'PRESENT',
            bluetoothVerified: true,
            rssi: input.rssi,
            markedAt: new Date(),
            locationVerification,
          }],
        { session: dbSession }
      );
      recordId = record._id;
    });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
      const existingDeviceRecord = await AttendanceRecord.findOne({
        sessionId: input.sessionId,
        deviceId: input.deviceId.trim(),
      }).select('studentId').lean();
      const existingStudentRecord = await AttendanceRecord.findOne({
        sessionId: input.sessionId,
        studentId: student._id,
      }).select('status markedAt').lean();
      const conflict = classifyAttendanceConflict(
        existingStudentRecord
          ? {
              studentId: String(student._id),
              status: existingStudentRecord.status,
              markedAt: existingStudentRecord.markedAt,
            }
          : null,
        existingDeviceRecord
          ? { studentId: String(existingDeviceRecord.studentId) }
          : null,
        String(student._id)
      );
      if (conflict?.kind === 'DEVICE_ALREADY_USED') {
        console.info('[AttendanceDevice]', {
          sessionId: input.sessionId,
          deviceHash: hashAttendanceDeviceId(input.deviceId),
          existingRecord: true,
          decision: 'rejected_duplicate_key_device',
        });
        throw new AttendanceWorkflowError(
          'This browser identity has already been used to mark attendance for another student in this session.',
          409,
          'DEVICE_ALREADY_USED'
        );
      }
      throw new AttendanceWorkflowError(
        'Your attendance has already been recorded for this session.',
        409,
        'STUDENT_ALREADY_MARKED',
        existingStudentRecord
          ? {
              attendance: {
                status: existingStudentRecord.status,
                markedAt: existingStudentRecord.markedAt,
              },
            }
          : undefined
      );
    }
    throw error;
  } finally {
    await dbSession.endSession();
  }
  if (!recordId) throw new Error('Attendance record was not created.');
  console.info('[AttendanceDevice]', {
    sessionId: input.sessionId,
    deviceHash: hashAttendanceDeviceId(input.deviceId),
    existingRecord: false,
    decision: 'accepted',
  });
  return {
    id: String(recordId),
    studentId: String(student._id),
    enrollmentNo: student.enrollmentNo,
    rollNumber: student.rollNumber,
    studentName: student.name,
    status: 'PRESENT' as const,
    bluetoothVerified: true,
    rssi: input.rssi,
    presentCount: await AttendanceRecord.countDocuments({
      sessionId: input.sessionId,
      status: 'PRESENT',
    }),
    markedAt: new Date(),
  };
}

export async function markPresentWithLink(input: {
  sessionId: string;
  publicToken: string;
  checkinProof: string;
  enrollmentNo: string;
  deviceId: string;
  location?: StudentLocationInput;
}) {
  const session = await getActiveSession(input.sessionId, input.publicToken);
  validateQrCheckinProof(input.sessionId, input.checkinProof);
  const student = await findEnrolledStudent(session.classId, input.enrollmentNo);
  const locationVerification = await verifyGeofence(session.classId, student._id, input.location);
  let recordId: Types.ObjectId | null = null;
  const dbSession = await mongoose.startSession();
  try {
    await dbSession.withTransaction(async () => {
      const existingStudentRecord = await AttendanceRecord.findOne({
        sessionId: input.sessionId,
        studentId: student._id,
      })
        .select('status markedAt')
        .session(dbSession)
        .lean();
      if (existingStudentRecord) {
        console.info('[AttendanceDevice]', {
          sessionId: input.sessionId,
          deviceHash: hashAttendanceDeviceId(input.deviceId),
          existingRecord: true,
          decision: 'already_marked_student',
        });
        throw new AttendanceWorkflowError(
          'Your attendance has already been recorded for this session.',
          409,
          'STUDENT_ALREADY_MARKED',
          {
            attendance: {
              status: existingStudentRecord.status,
              markedAt: existingStudentRecord.markedAt,
            },
          }
        );
      }

      const existingDeviceRecord = await AttendanceRecord.findOne({
        sessionId: input.sessionId,
        deviceId: input.deviceId.trim(),
      })
        .select('studentId')
        .session(dbSession)
        .lean();
      const deviceConflict = classifyAttendanceConflict(
        null,
        existingDeviceRecord
          ? {
              studentId: String(existingDeviceRecord.studentId),
              status: existingDeviceRecord.status,
            }
          : null,
        String(student._id)
      );
      if (deviceConflict?.kind === 'DEVICE_ALREADY_USED') {
        console.info('[AttendanceDevice]', {
          sessionId: input.sessionId,
          deviceHash: hashAttendanceDeviceId(input.deviceId),
          existingRecord: true,
          decision: 'rejected_different_student',
        });
        throw new AttendanceWorkflowError(
          'This browser identity has already been used to mark attendance for another student in this session.',
          409,
          'DEVICE_ALREADY_USED'
        );
      }

      const currentSession = await AttendanceSession.findOneAndUpdate(
        {
          _id: session._id,
          status: 'ACTIVE',
          expiresAt: { $gt: new Date() },
        },
        { $inc: { attendanceRevision: 1, presentCount: 1 } },
        { new: true, session: dbSession }
      );
      if (!currentSession) throw activeSessionError();
      const [record] = await AttendanceRecord.create(
        [
          {
            sessionId: input.sessionId,
            studentId: student._id,
            deviceId: input.deviceId.trim(),
            rollNumber: student.rollNumber,
            enrollmentNo: student.enrollmentNo,
            studentName: student.name,
            status: 'PRESENT',
            bluetoothVerified: false,
            markedAt: new Date(),
            locationVerification,
          }],
        { session: dbSession }
      );
      recordId = record._id;
    });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
      const existingDeviceRecord = await AttendanceRecord.findOne({
        sessionId: input.sessionId,
        deviceId: input.deviceId.trim(),
      }).select('studentId').lean();
      const existingStudentRecord = await AttendanceRecord.findOne({
        sessionId: input.sessionId,
        studentId: student._id,
      }).select('status markedAt').lean();
      const conflict = classifyAttendanceConflict(
        existingStudentRecord
          ? {
              studentId: String(student._id),
              status: existingStudentRecord.status,
              markedAt: existingStudentRecord.markedAt,
            }
          : null,
        existingDeviceRecord
          ? { studentId: String(existingDeviceRecord.studentId) }
          : null,
        String(student._id)
      );
      if (conflict?.kind === 'DEVICE_ALREADY_USED') {
        console.info('[AttendanceDevice]', {
          sessionId: input.sessionId,
          deviceHash: hashAttendanceDeviceId(input.deviceId),
          existingRecord: true,
          decision: 'rejected_duplicate_key_device',
        });
        throw new AttendanceWorkflowError(
          'This browser identity has already been used to mark attendance for another student in this session.',
          409,
          'DEVICE_ALREADY_USED'
        );
      }
      if (conflict?.kind === 'STUDENT_ALREADY_MARKED') {
        console.info('[AttendanceDevice]', {
          sessionId: input.sessionId,
          deviceHash: hashAttendanceDeviceId(input.deviceId),
          existingRecord: true,
          decision: 'already_marked_student_after_duplicate_key',
        });
        throw new AttendanceWorkflowError(
          'Your attendance has already been recorded for this session.',
          409,
          'STUDENT_ALREADY_MARKED',
          {
            attendance: conflict.attendance,
          }
        );
      }
      throw new AttendanceWorkflowError(
        'Your attendance has already been recorded for this session.',
        409,
        'STUDENT_ALREADY_MARKED'
      );
    }
    throw error;
  } finally {
    await dbSession.endSession();
  }
  if (!recordId) throw new Error('Attendance record was not created.');
  console.info('[AttendanceDevice]', {
    sessionId: input.sessionId,
    deviceHash: hashAttendanceDeviceId(input.deviceId),
    existingRecord: false,
    decision: 'accepted',
  });
  return {
    id: String(recordId),
    studentId: String(student._id),
    enrollmentNo: student.enrollmentNo,
    rollNumber: student.rollNumber,
    studentName: student.name,
    status: 'PRESENT' as const,
    bluetoothVerified: false,
    presentCount: await AttendanceRecord.countDocuments({
      sessionId: input.sessionId,
      status: 'PRESENT',
    }),
    markedAt: new Date(),
  };
}

export async function markPresentWithAttendanceCode(input: {
  attendanceCode: string;
  studentId: string;
  deviceId: string;
  location?: StudentLocationInput;
}) {
  const studentId = new Types.ObjectId(input.studentId);
  const session = await AttendanceSession.findOne({
    attendanceCode: input.attendanceCode,
    status: 'ACTIVE',
    expiresAt: { $gt: new Date() },
    enrolledStudentIds: studentId,
  })
    .select('+attendanceCode +publicToken')
    .lean();
  if (!session) {
    throw new AttendanceWorkflowError(
      'This attendance code is invalid, expired, or not for one of your enrolled classes.',
      404,
      'ATTENDANCE_CODE_INVALID'
    );
  }
  const [student, classRecord] = await Promise.all([
    Student.findOne({ _id: studentId, isActive: true }).select('enrollmentNo').lean(),
    AcademicClass.findOne({
      _id: session.classId,
      kind: 'CLASS',
      isActive: true,
    }).select('_id').lean(),
  ]);
  if (!student || !classRecord) {
    throw new AttendanceWorkflowError(
      'This attendance code is invalid, expired, or not for one of your enrolled classes.',
      404,
      'ATTENDANCE_CODE_INVALID'
    );
  }
  const record = await markPresentWithLink({
    sessionId: session.sessionId,
    publicToken: session.publicToken,
    checkinProof: createQrCheckinProof(session.sessionId),
    enrollmentNo: student.enrollmentNo,
    deviceId: input.deviceId,
    location: input.location,
  });
  return { ...record, sessionId: session.sessionId };
}

export async function markPresentFromGeofence(input: {
  studentId: string;
  deviceId: string;
  location: StudentLocationInput;
}) {
  const studentId = new Types.ObjectId(input.studentId);
  const student = await Student.findOne({ _id: studentId, isActive: true })
    .select('name enrollmentNo')
    .lean();
  if (!student) {
    throw new AttendanceWorkflowError('Student account is unavailable.', 401, 'STUDENT_UNAVAILABLE');
  }
  const activeSessions = await AttendanceSession.find({
    status: 'ACTIVE',
    expiresAt: { $gt: new Date() },
    enrolledStudentIds: studentId,
  })
    .select('sessionId classId startedAt +publicToken')
    .populate<{
      classId: Pick<AcademicClassFields, 'kind' | 'isActive' | 'geofencing'> & {
        _id: Types.ObjectId;
      } | null;
    }>('classId', 'kind isActive geofencing')
    .sort({ startedAt: -1 })
    .lean();
  const candidates: typeof activeSessions = [];
  for (const session of activeSessions) {
    const classRecord = session.classId;
    if (!classRecord?.isActive || classRecord.kind !== 'CLASS') continue;
    const boundary = await resolveGeofenceBoundary(
      classRecord._id,
      studentId,
      classRecord.geofencing
    );
    if (boundary && isLocationWithinGeofence(input.location, boundary)) {
      candidates.push(session);
    }
  }
  if (candidates.length === 0) return [];

  const validationFailure = validateLocationInput(
    input.location,
    env.GPS_LOCATION_MAX_AGE_MS,
    env.MAX_GPS_ACCURACY_METERS
  );
  if (validationFailure) {
    await AuditLog.create({
      actorId: studentId,
      action: 'LOCATION_VERIFICATION_FAILED',
      entityType: 'AttendanceSession',
      entityId: candidates[0].sessionId,
      reason: validationFailure,
      details: { accuracyInMeters: input.location.accuracy },
    });
    const messages: Record<string, string> = {
      INVALID_LOCATION: 'The submitted GPS coordinates are invalid.',
      INVALID_LOCATION_ACCURACY: 'The reported GPS accuracy is invalid.',
      INVALID_LOCATION_TIMESTAMP: 'The GPS location timestamp is invalid.',
      STALE_LOCATION: 'Your GPS location is stale. Please retry location access.',
      POOR_GPS_ACCURACY: 'Your GPS accuracy is insufficient. Please move to an open area and retry.',
    };
    throw new AttendanceWorkflowError(
      messages[validationFailure],
      400,
      validationFailure
    );
  }

  const existingRecords = await AttendanceRecord.find({
    sessionId: { $in: candidates.map((session) => session.sessionId) },
    studentId,
  }).select('sessionId').lean();
  const alreadyMarked = new Set(existingRecords.map((record) => record.sessionId));
  const records = [];
  for (const session of candidates) {
    if (alreadyMarked.has(session.sessionId)) continue;
    try {
      const record = await markPresentWithLink({
        sessionId: session.sessionId,
        publicToken: session.publicToken,
        checkinProof: createQrCheckinProof(session.sessionId),
        enrollmentNo: student.enrollmentNo,
        deviceId: input.deviceId,
        location: input.location,
      });
      records.push({ ...record, sessionId: session.sessionId });
    } catch (error) {
      if (
        error instanceof AttendanceWorkflowError &&
        error.code === 'STUDENT_ALREADY_MARKED'
      ) {
        continue;
      }
      throw error;
    }
  }
  return records;
}

async function closeSession(sessionId: string, teacherId?: string, expired = false) {
  const dbSession = await mongoose.startSession();
  let closed = false;
  try {
    await dbSession.withTransaction(async () => {
      const filter: Record<string, unknown> = {
        sessionId,
        status: 'ACTIVE',
      };
      if (teacherId) filter.teacherId = new Types.ObjectId(teacherId);
      const session = await AttendanceSession.findOneAndUpdate(
        filter,
        {
          $set: {
            status: expired ? 'EXPIRED' : 'ENDED',
            endedAt: new Date(),
            broadcasterStatus: 'STOPPED',
          },
        },
        { new: true, session: dbSession }
      );
      if (!session) return;
      const rosterSnapshot = session.enrolledStudentIds || [];
      const rosterIds = rosterSnapshot.length > 0
        ? rosterSnapshot
        : (await Enrollment.find({ classId: session.classId, isActive: true })
            .select('studentId')
            .session(dbSession))
            .map((enrollment) => enrollment.studentId);
      const students = await Student.find({ _id: { $in: rosterIds } }).session(dbSession);
      const participantEnrollments = await Enrollment.find({
        classId: session.classId,
        studentId: { $in: rosterIds },
      })
        .select('studentId participantIdentifier')
        .session(dbSession)
        .lean();
      const identifierByStudent = new Map(
        participantEnrollments
          .filter((enrollment) => enrollment.participantIdentifier)
          .map((enrollment) => [String(enrollment.studentId), enrollment.participantIdentifier as string])
      );
      const existing = await AttendanceRecord.find({ sessionId }).select('studentId').session(dbSession);
      const existingIds = new Set(existing.map((record) => String(record.studentId)));
      const absentRecords = students.flatMap((student) => {
        if (existingIds.has(String(student._id))) return [];
        const identifier = identifierByStudent.get(String(student._id));
        return [{
          sessionId,
          studentId: student._id,
          rollNumber: identifier || student.rollNumber,
          enrollmentNo: identifier || student.enrollmentNo,
          studentName: student.name,
          status: 'ABSENT' as const,
          bluetoothVerified: false,
        }];
      });
      if (absentRecords.length > 0) {
        await AttendanceRecord.insertMany(absentRecords, { session: dbSession, ordered: false });
      }
      closed = true;
    });
  } finally {
    await dbSession.endSession();
  }
  return closed;
}

export async function endAttendanceSession(sessionId: string, teacherId: string) {
  const closed = await closeSession(sessionId, teacherId);
  if (!closed) {
    throw new AttendanceWorkflowError('Active attendance session not found.', 404, 'NOT_FOUND');
  }
  return getAttendanceSessionReport(sessionId);
}

export async function expireAttendanceSessions() {
  const expiredSessions = await AttendanceSession.find({
    status: 'ACTIVE',
    expiresAt: { $lte: new Date() },
  }).select('sessionId');
  for (const session of expiredSessions) {
    await closeSession(session.sessionId, undefined, true);
  }
  return expiredSessions.map((session) => session.sessionId);
}

export async function saveAttendanceSession(sessionId: string, teacherId: string) {
  const session = await AttendanceSession.findOne({
    sessionId,
    teacherId: new Types.ObjectId(teacherId),
    status: { $in: ['ENDED', 'EXPIRED'] },
  });
  if (!session) {
    throw new AttendanceWorkflowError('End the attendance session before saving it.', 409, 'SESSION_NOT_ENDED');
  }
  if (!session.savedAt) {
    session.savedAt = new Date();
    await session.save();
    await AuditLog.create({
      actorId: new Types.ObjectId(teacherId),
      action: 'ATTENDANCE_SESSION_SAVED',
      entityType: 'AttendanceSession',
      entityId: sessionId,
      details: {
        classId: String(session.classId),
        ...(session.subjectId ? { subjectId: String(session.subjectId) } : {}),
      },
    });
  }
  return getAttendanceSessionReport(sessionId);
}

export async function getAttendanceSessionReport(sessionId: string) {
  const session = await AttendanceSession.findOne({ sessionId })
    .populate<{ classId: PopulatedClass | null }>(
      'classId',
      'kind eventName collegeName branch semester section academicYear'
    )
    .populate<{ subjectId: PopulatedSubject | null }>('subjectId', 'name code')
    .populate<{ teacherId: PopulatedTeacher | null }>('teacherId', 'name')
    .lean();
  if (!session) {
    throw new AttendanceWorkflowError('Attendance session not found.', 404, 'NOT_FOUND');
  }
  const records = await AttendanceRecord.find({ sessionId }).sort({ rollNumber: 1 }).lean();
  const classId =
    session.classId && typeof session.classId === 'object' && '_id' in session.classId
      ? session.classId._id
      : session.classId;
  const rosterSnapshot = session.enrolledStudentIds || [];
  const rosterIds = rosterSnapshot.length > 0
    ? rosterSnapshot
    : (await Enrollment.find({ classId, isActive: true }).select('studentId').lean())
        .map((enrollment) => enrollment.studentId);
  const roster = await Student.find({ _id: { $in: rosterIds } }).lean();
  const participantEnrollments = await Enrollment.find({
    classId,
    studentId: { $in: rosterIds },
  })
    .select('studentId participantIdentifier')
    .lean();
  const identifierByStudent = new Map(
    participantEnrollments
      .filter((enrollment) => enrollment.participantIdentifier)
      .map((enrollment) => [String(enrollment.studentId), enrollment.participantIdentifier as string])
  );
  const recordByStudent = new Map(
    records.map((record) => [String(record.studentId), record])
  );
  const students = roster.map((student) => {
    const record = recordByStudent.get(String(student._id));
    const identifier = identifierByStudent.get(String(student._id));
    return {
      id: String(student._id),
      rollNumber: identifier || student.rollNumber,
      enrollmentNo: identifier || student.enrollmentNo,
      name: student.name,
      status: record?.status || (session.status === 'ACTIVE' ? 'PENDING' : 'ABSENT'),
      bluetoothVerified: record?.bluetoothVerified || false,
      rssi: record?.rssi,
      markedAt: record?.markedAt,
    };
  });
  const presentCount = records.filter((record) => record.status === 'PRESENT').length;
  const absentCount = records.filter((record) => record.status === 'ABSENT').length;
  const classDetails = session.classId;
  const subjectDetails = session.subjectId;
  const teacherDetails = session.teacherId;
  return {
    session: {
      sessionId: session.sessionId,
      classId: String(classId),
      subjectId:
        subjectDetails && typeof subjectDetails === 'object' && '_id' in subjectDetails
          ? String(subjectDetails._id)
          : subjectDetails ? String(subjectDetails) : '',
      teacherId:
        teacherDetails && typeof teacherDetails === 'object' && '_id' in teacherDetails
          ? String(teacherDetails._id)
          : String(teacherDetails),
      collegeName: String(populatedField(classDetails, 'collegeName') || ''),
      kind: String(populatedField(classDetails, 'kind') || 'CLASS'),
      eventName: String(populatedField(classDetails, 'eventName') || ''),
      branch: String(populatedField(classDetails, 'branch') || ''),
      semester: String(populatedField(classDetails, 'semester') || ''),
      section: String(populatedField(classDetails, 'section') || ''),
      academicYear: session.academicYear,
      subjectName:
        session.subjectName || String(populatedField(subjectDetails, 'name') || 'Subject'),
      teacherName: String(populatedField(teacherDetails, 'name') || ''),
      lectureNumber: session.lectureNumber,
      startedAt: session.startedAt,
      expiresAt: session.expiresAt,
      endedAt: session.endedAt,
      status: session.status,
      broadcasterStatus: session.broadcasterStatus,
      savedAt: session.savedAt,
    },
    records,
    students,
    totals: {
      totalStudents: students.length,
      present: presentCount,
      absent: absentCount,
      pending: students.filter((student) => student.status === 'PENDING').length,
      attendancePercentage:
        students.length === 0 ? 0 : Math.round((presentCount / students.length) * 1000) / 10,
    },
  };
}

async function getAttendanceHistory(query: Record<string, unknown>, limit?: number) {
  const sessionsQuery = AttendanceSession.find(query)
    .populate<{ classId: PopulatedClass | null }>(
      'classId',
      'kind eventName collegeName branch semester section academicYear'
    )
    .populate<{ subjectId: PopulatedSubject | null }>('subjectId', 'name code')
    .populate<{ teacherId: PopulatedTeacher | null }>('teacherId', 'name')
    .sort({ startedAt: -1 });
  if (limit) sessionsQuery.limit(limit);
  const sessions = await sessionsQuery.lean();
  if (sessions.length === 0) return [];
  const counts = await AttendanceRecord.aggregate([
    { $match: { sessionId: { $in: sessions.map((session) => session.sessionId) } } },
    {
      $group: {
        _id: '$sessionId',
        total: { $sum: 1 },
        present: { $sum: { $cond: [{ $eq: ['$status', 'PRESENT'] }, 1, 0] } },
        absent: { $sum: { $cond: [{ $eq: ['$status', 'ABSENT'] }, 1, 0] } },
      },
    },
  ]);
  const countsBySession = new Map(counts.map((count) => [count._id, count]));
  return sessions.map((session) => {
    const classDetails = session.classId;
    const subjectDetails = session.subjectId;
    const teacherDetails = session.teacherId;
    const totals = countsBySession.get(session.sessionId) || { total: 0, present: 0, absent: 0 };
    return {
      sessionId: session.sessionId,
      classId:
        classDetails && typeof classDetails === 'object' && '_id' in classDetails
          ? String(classDetails._id)
          : String(classDetails),
      collegeName: String(populatedField(classDetails, 'collegeName') || ''),
      kind: String(populatedField(classDetails, 'kind') || 'CLASS'),
      eventName: String(populatedField(classDetails, 'eventName') || ''),
      branch: String(populatedField(classDetails, 'branch') || ''),
      semester: String(populatedField(classDetails, 'semester') || ''),
      section: String(populatedField(classDetails, 'section') || ''),
      academicYear: session.academicYear,
      subjectId:
        subjectDetails && typeof subjectDetails === 'object' && '_id' in subjectDetails
          ? String(subjectDetails._id)
          : subjectDetails ? String(subjectDetails) : '',
      subjectName:
        session.subjectName || String(populatedField(subjectDetails, 'name') || 'Subject'),
      teacherName: String(populatedField(teacherDetails, 'name') || ''),
      lectureNumber: session.lectureNumber,
      startedAt: session.startedAt,
      endedAt: session.endedAt,
      totalStudents: totals.total,
      present: totals.present,
      absent: totals.absent,
      attendancePercentage:
        totals.total === 0 ? 0 : Math.round((totals.present / totals.total) * 1000) / 10,
    };
  });
}

export async function listTeacherAttendanceHistory(
  teacherId: string,
  filters: {
    classId?: string;
    subjectId?: string;
    from?: Date;
    to?: Date;
    limit: number;
  }
) {
  const query: Record<string, unknown> = {
    teacherId: new Types.ObjectId(teacherId),
    status: { $in: ['ENDED', 'EXPIRED'] },
  };
  if (filters.classId) query.classId = new Types.ObjectId(filters.classId);
  if (filters.subjectId) query.subjectId = new Types.ObjectId(filters.subjectId);
  if (filters.from || filters.to) {
    const startedAt: Record<string, Date> = {};
    if (filters.from) startedAt.$gte = filters.from;
    if (filters.to) startedAt.$lte = filters.to;
    query.startedAt = startedAt;
  }
  return getAttendanceHistory(query, filters.limit);
}

export async function listAdminAttendanceHistory(filters: {
  branch?: string;
  semester?: string;
  section?: string;
}) {
  const query: Record<string, unknown> = {
    status: { $in: ['ENDED', 'EXPIRED'] },
  };
  const classFilter: Record<string, string> = {};
  if (filters.branch) classFilter.branch = filters.branch;
  if (filters.semester) classFilter.semester = filters.semester;
  if (filters.section) classFilter.section = filters.section;
  if (Object.keys(classFilter).length > 0) {
    const classes = await AcademicClass.find(classFilter).select('_id').lean();
    if (classes.length === 0) return [];
    query.classId = { $in: classes.map((classRecord) => classRecord._id) };
  }
  return getAttendanceHistory(query);
}

export async function getAdminStudentAttendanceSummary(filters: {
  branch: string;
  semester: string;
  section?: string;
  enrollmentNo?: string;
}) {
  const classFilter: Record<string, string> = {
    branch: filters.branch,
    semester: filters.semester,
  };
  if (filters.section) classFilter.section = filters.section;
  const classes = await AcademicClass.find(classFilter)
    .select('_id')
    .lean();
  if (classes.length === 0) return { sessionCount: 0, students: [] };

  const classIds = classes.map((classRecord) => classRecord._id);
  const [sessions, enrollments] = await Promise.all([
    AttendanceSession.find({
      classId: { $in: classIds },
      status: { $in: ['ENDED', 'EXPIRED'] },
    })
      .select('sessionId classId enrolledStudentIds')
      .lean(),
    Enrollment.find({ classId: { $in: classIds }, isActive: true })
      .select('classId studentId')
      .lean(),
  ]);
  const activeStudentsByClass = new Map<string, Types.ObjectId[]>();
  for (const enrollment of enrollments) {
    const classId = String(enrollment.classId);
    const students = activeStudentsByClass.get(classId) || [];
    students.push(enrollment.studentId);
    activeStudentsByClass.set(classId, students);
  }

  const attendanceByStudent = new Map<string, { attended: number; total: number }>();
  for (const enrollment of enrollments) {
    const studentId = String(enrollment.studentId);
    if (!attendanceByStudent.has(studentId)) {
      attendanceByStudent.set(studentId, { attended: 0, total: 0 });
    }
  }

  const rosterBySession = new Map<string, Types.ObjectId[]>();
  for (const session of sessions) {
    const roster = session.enrolledStudentIds.length > 0
      ? session.enrolledStudentIds
      : activeStudentsByClass.get(String(session.classId)) || [];
    const uniqueRoster = [...new Map(roster.map((studentId) => [String(studentId), studentId])).values()];
    rosterBySession.set(session.sessionId, uniqueRoster);
    for (const studentId of uniqueRoster) {
      const key = String(studentId);
      const attendance = attendanceByStudent.get(key) || { attended: 0, total: 0 };
      attendance.total += 1;
      attendanceByStudent.set(key, attendance);
    }
  }

  const records = sessions.length > 0
    ? await AttendanceRecord.find({
        sessionId: { $in: sessions.map((session) => session.sessionId) },
      })
        .select('sessionId studentId status enrollmentNo studentName')
        .lean()
    : [];
  const recordByStudent = new Map<string, typeof records[number]>();
  const recordBySessionStudent = new Map<string, 'PRESENT' | 'ABSENT'>();
  for (const record of records) {
    const studentId = String(record.studentId);
    const key = `${record.sessionId}:${studentId}`;
    recordBySessionStudent.set(key, record.status);
    if (!recordByStudent.has(studentId)) recordByStudent.set(studentId, record);
  }
  for (const session of sessions) {
    for (const studentId of rosterBySession.get(session.sessionId) || []) {
      if (recordBySessionStudent.get(`${session.sessionId}:${String(studentId)}`) !== 'PRESENT') {
        continue;
      }
      const attendance = attendanceByStudent.get(String(studentId));
      if (attendance) attendance.attended += 1;
    }
  }

  const studentIds = [...attendanceByStudent.keys()].map((studentId) => new Types.ObjectId(studentId));
  const students = await Student.find({ _id: { $in: studentIds } })
    .select('enrollmentNo name branch semester section academicYear')
    .lean();
  const studentById = new Map(students.map((student) => [String(student._id), student]));
  const search = filters.enrollmentNo?.trim().toLocaleUpperCase();
  const summaryStudents = [...attendanceByStudent.entries()].map(([studentId, attendance]) => {
    const student = studentById.get(studentId);
    const record = recordByStudent.get(studentId);
    return {
      id: studentId,
      enrollmentNo: student?.enrollmentNo || record?.enrollmentNo || '',
      name: student?.name || record?.studentName || 'Former student',
      branch: student?.branch || filters.branch,
      semester: student?.semester || filters.semester,
      section: student?.section || filters.section || '',
      academicYear: student?.academicYear || '',
      attendedSessions: attendance.attended,
      totalSessions: attendance.total,
      attendancePercentage: attendance.total === 0
        ? null
        : Math.round((attendance.attended / attendance.total) * 1000) / 10,
    };
  }).filter((student) =>
    !search || student.enrollmentNo.toLocaleUpperCase().includes(search)
  ).sort((left, right) => left.enrollmentNo.localeCompare(right.enrollmentNo));

  return {
    sessionCount: sessions.length,
    students: summaryStudents,
  };
}

export async function updateTeacherAttendanceRecord(
  sessionId: string,
  studentId: string,
  teacherId: string,
  status: 'PRESENT' | 'ABSENT'
) {
  const dbSession = await mongoose.startSession();
  try {
    await dbSession.withTransaction(async () => {
      const session = await AttendanceSession.findOne({
        sessionId,
        teacherId: new Types.ObjectId(teacherId),
        status: { $in: ['ENDED', 'EXPIRED'] },
      }).session(dbSession);
      if (!session) {
        throw new AttendanceWorkflowError('Completed attendance session not found.', 404, 'NOT_FOUND');
      }

      const rosterIds = session.enrolledStudentIds.length > 0
        ? session.enrolledStudentIds
        : (await Enrollment.find({ classId: session.classId, isActive: true })
            .select('studentId')
            .session(dbSession))
            .map((enrollment) => enrollment.studentId);
      const studentObjectId = new Types.ObjectId(studentId);
      if (!rosterIds.some((id) => id.equals(studentObjectId))) {
        throw new AttendanceWorkflowError('Student is not part of this attendance session.', 404, 'NOT_FOUND');
      }
      const student = await Student.findById(studentObjectId).session(dbSession);
      if (!student) {
        throw new AttendanceWorkflowError('Student not found.', 404, 'NOT_FOUND');
      }
      const enrollment = await Enrollment.findOne({
        classId: session.classId,
        studentId: studentObjectId,
      })
        .select('participantIdentifier')
        .session(dbSession)
        .lean();
      const participantIdentifier = enrollment?.participantIdentifier;

      const record = await AttendanceRecord.findOne({ sessionId, studentId: studentObjectId })
        .session(dbSession);
      const previousStatus = record?.status;
      if (record && previousStatus !== status) {
        record.status = status;
        record.bluetoothVerified = false;
        record.rssi = undefined;
        record.markedAt = status === 'PRESENT' ? new Date() : undefined;
        await record.save({ session: dbSession });
      } else if (!record) {
        await AttendanceRecord.create([{
          sessionId,
          studentId: studentObjectId,
          rollNumber: participantIdentifier || student.rollNumber,
          enrollmentNo: participantIdentifier || student.enrollmentNo,
          studentName: student.name,
          status,
          bluetoothVerified: false,
          markedAt: status === 'PRESENT' ? new Date() : undefined,
        }], { session: dbSession });
      }

      if (previousStatus !== status) {
        const presentCount = await AttendanceRecord.countDocuments({
          sessionId,
          status: 'PRESENT',
        }).session(dbSession);
        await AttendanceSession.updateOne(
          { _id: session._id },
          { $set: { presentCount }, $inc: { attendanceRevision: 1 } },
          { session: dbSession }
        );
        await AuditLog.create([{
          actorId: new Types.ObjectId(teacherId),
          action: 'ATTENDANCE_RECORD_MANUALLY_UPDATED',
          entityType: 'AttendanceRecord',
          entityId: `${sessionId}:${studentId}`,
          details: {
            previousStatus: previousStatus || 'PENDING',
            status,
            enrollmentNo: participantIdentifier || student.enrollmentNo,
          },
        }], { session: dbSession });
      }
    });
  } finally {
    await dbSession.endSession();
  }
  return getAttendanceSessionReport(sessionId);
}

export async function deleteTeacherAttendanceSession(sessionId: string, teacherId: string) {
  const dbSession = await mongoose.startSession();
  try {
    await dbSession.withTransaction(async () => {
      const session = await AttendanceSession.findOne({
        sessionId,
        teacherId: new Types.ObjectId(teacherId),
        status: { $in: ['ENDED', 'EXPIRED'] },
      }).session(dbSession);
      if (!session) {
        throw new AttendanceWorkflowError('Completed attendance session not found.', 404, 'NOT_FOUND');
      }

      const deletedRecords = await AttendanceRecord.deleteMany({ sessionId }, { session: dbSession });
      await AttendanceSession.deleteOne({ _id: session._id }, { session: dbSession });
      await AuditLog.create([{
        actorId: new Types.ObjectId(teacherId),
        action: 'ATTENDANCE_SESSION_DELETED',
        entityType: 'AttendanceSession',
        entityId: sessionId,
        details: {
          classId: String(session.classId),
          ...(session.subjectId ? { subjectId: String(session.subjectId) } : {}),
          attendanceRecordsDeleted: deletedRecords.deletedCount,
        },
      }], { session: dbSession });
    });
  } finally {
    await dbSession.endSession();
  }
}

export async function getTeacherAttendanceSession(sessionId: string, teacherId: string) {
  const session = await AttendanceSession.findOne({ sessionId })
    .select('+publicToken +attendanceCode')
    .lean();
  if (!session) {
    throw new AttendanceWorkflowError('Attendance session not found.', 404, 'NOT_FOUND');
  }
  const authorized = session.teacherId.equals(teacherId) || await AcademicClass.exists({
    _id: session.classId,
    isActive: true,
  });
  if (!authorized) {
    throw new AttendanceWorkflowError('You are not assigned to this attendance session.', 403, 'FORBIDDEN');
  }
  const report = await getAttendanceSessionReport(sessionId);
  const attendanceUrl = studentAttendanceUrl(sessionId, session.publicToken);
  const attendanceCode =
    session.status === 'ACTIVE' && session.expiresAt.getTime() > Date.now()
      ? session.attendanceCode
      : undefined;
  return {
    ...report,
    session: {
      ...report.session,
      attendanceCode,
    },
    attendanceUrl,
    broadcasterStatus: session.broadcasterStatus,
    savedAt: session.savedAt,
  };
}

export async function authorizeSessionRoom(
  sessionId: string,
  publicToken: string | undefined,
  userId: string | undefined
) {
  const session = await AttendanceSession.findOne({ sessionId, status: 'ACTIVE' })
    .select('+publicTokenHash')
    .lean();
  if (!session || session.expiresAt.getTime() <= Date.now()) return false;
  if (userId) {
    if (session.teacherId.equals(userId)) return 'teacher' as const;
    const availableClass = await AcademicClass.exists({
      _id: session.classId,
      isActive: true,
    });
    if (availableClass) return 'teacher' as const;
  }
  if (!publicToken || !tokenMatches(publicToken, session.publicTokenHash)) return false;
  return 'participant' as const;
}
