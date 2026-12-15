import mongoose, { Types } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { AcademicClass, AcademicClassFields } from '../models/AcademicClass';
import { Enrollment } from '../models/Enrollment';
import { Student, StudentFields } from '../models/Student';
import { StudentDevice } from '../models/StudentDevice';
import { Subject, SubjectFields } from '../models/Subject';
import { User, UserFields } from '../models/User';
import { AttendanceSession } from '../models/AttendanceSession';
import type { GeofencePoint } from './geofencingService';

type PopulatedTeacher = Pick<UserFields, 'name' | 'email' | 'role'> & {
  _id: Types.ObjectId;
};
type PopulatedSubject = Pick<SubjectFields, 'code' | 'name' | 'type'> & {
  _id: Types.ObjectId;
};
type PopulatedStudent = Pick<StudentFields, 'rollNumber' | 'enrollmentNo' | 'name'> & {
  _id: Types.ObjectId;
};
type ClassOutputRecord = Omit<AcademicClassFields, 'teacherIds' | 'subjectIds'> & {
  _id: Types.ObjectId;
  teacherIds: unknown[];
  subjectIds: unknown[];
};

export interface NewClassStudent {
  rollNumber: string;
  enrollmentNo?: string;
  name: string;
  email?: string;
  mobileNumber?: string;
  participantIdentifier?: string;
}

export interface NewClassInput {
  kind?: 'CLASS' | 'EVENT';
  collegeName: string;
  branch: string;
  semester: string;
  section: string;
  academicYear: string;
  teacherIds: string[];
  subjectIds: string[];
  students: NewClassStudent[];
  geofencing?: {
    enabled: boolean;
    shape?: 'CIRCLE' | 'POLYGON';
    latitude?: number;
    longitude?: number;
    points?: GeofencePoint[];
    radius: number;
  };
  eventName?: string;
  eventDescription?: string;
  eventDate?: string;
  venue?: string;
  participantIdentifierLabel?: string;
}

function objectFields(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null
    ? value as Record<string, unknown>
    : null;
}

function fieldText(fields: Record<string, unknown>, key: string) {
  return typeof fields[key] === 'string' ? fields[key] as string : '';
}

function classOutput(
  classRecord: ClassOutputRecord,
  totalStudents: number
) {
  const teachers = classRecord.teacherIds.flatMap((value) => {
    const fields = objectFields(value);
    if (!fields || !fields._id) return [];
    return [{
      id: String(fields._id),
      name: fieldText(fields, 'name'),
      email: fieldText(fields, 'email'),
      isActive: typeof fields.isActive === 'boolean' ? fields.isActive : undefined,
    }];
  });
  const subjects = classRecord.subjectIds.flatMap((value) => {
    const fields = objectFields(value);
    if (!fields || !fields._id) return [];
    return [{
      id: String(fields._id),
      code: fieldText(fields, 'code'),
      name: fieldText(fields, 'name'),
      type: fields.type === 'PRACTICAL' ? 'PRACTICAL' as const : 'THEORY' as const,
      branch: fieldText(fields, 'branch') || classRecord.branch,
      semester: fieldText(fields, 'semester') || classRecord.semester,
      academicYear: fieldText(fields, 'academicYear') || classRecord.academicYear,
      weeklyLectures: typeof fields.weeklyLectures === 'number' ? fields.weeklyLectures : 0,
    }];
  });
  return {
    id: String(classRecord._id),
    kind: classRecord.kind || 'CLASS',
    collegeName: classRecord.collegeName,
    branch: classRecord.kind === 'EVENT' ? 'EVENT' : classRecord.branch,
    semester: classRecord.kind === 'EVENT' ? '' : classRecord.semester,
    section: classRecord.kind === 'EVENT' ? '' : classRecord.section,
    academicYear: classRecord.academicYear,
    eventName: classRecord.eventName,
    eventDescription: classRecord.eventDescription,
    eventDate: classRecord.eventDate,
    venue: classRecord.venue,
    participantIdentifierLabel: classRecord.participantIdentifierLabel,
    teachers,
    subjects,
    totalStudents,
    isActive: classRecord.isActive,
    geofencing: classRecord.geofencing
      ? {
          enabled: Boolean(classRecord.geofencing.enabled),
          shape: classRecord.geofencing.shape ?? (classRecord.geofencing.points ? 'POLYGON' : 'CIRCLE'),
          latitude: classRecord.geofencing.latitude,
          longitude: classRecord.geofencing.longitude,
          points: classRecord.geofencing.points,
          radius: classRecord.geofencing.radius ?? 50,
        }
          : { enabled: false, shape: 'CIRCLE', radius: 50 },
    createdAt: classRecord.createdAt,
  };
}

export async function listClassesForUser(userId: string, canViewAllClasses: boolean) {
  const filter = canViewAllClasses
    ? { isActive: true }
    : { isActive: true, teacherIds: new Types.ObjectId(userId) };
  const classRecords = await AcademicClass.find(filter)
    .populate<{ teacherIds: PopulatedTeacher[] }>('teacherIds', 'name email role')
    .populate<{ subjectIds: PopulatedSubject[] }>('subjectIds', 'code name type')
    .sort({ branch: 1, semester: 1, section: 1 })
    .lean();
  if (classRecords.length === 0) return [];

  const counts = await Enrollment.aggregate<{ _id: Types.ObjectId; total: number }>([
    {
      $match: {
        classId: { $in: classRecords.map((record) => record._id) },
        isActive: true,
      },
    },
    { $group: { _id: '$classId', total: { $sum: 1 } } },
  ]);
  const countByClass = new Map(counts.map((entry) => [String(entry._id), entry.total]));
  return classRecords.map((record) =>
    classOutput(
      record,
      countByClass.get(String(record._id)) || 0
    )
  );
}

export async function getClassForUser(
  classId: string,
  userId: string,
  canViewAllClasses: boolean
) {
  if (!Types.ObjectId.isValid(classId)) return null;
  const filter = canViewAllClasses
    ? { _id: classId, isActive: true }
    : { _id: classId, isActive: true, teacherIds: new Types.ObjectId(userId) };
  const classRecord = await AcademicClass.findOne(filter)
    .populate<{ teacherIds: PopulatedTeacher[] }>('teacherIds', 'name email role')
    .populate<{ subjectIds: PopulatedSubject[] }>('subjectIds', 'code name type weeklyLectures')
    .lean();
  if (!classRecord) return null;

  const enrollments = await Enrollment.find({
    classId: classRecord._id,
    isActive: true,
  })
    .populate<{ studentId: PopulatedStudent | null }>(
      'studentId',
      'rollNumber enrollmentNo name email mobileNumber'
    )
    .sort({ enrolledAt: 1 })
    .lean();
  const students = enrollments.flatMap((enrollment) => {
    const student = enrollment.studentId;
    if (!student) return [];
    return [{
      id: String(student._id),
      rollNumber: student.rollNumber,
      enrollmentNo: classRecord.kind === 'EVENT'
        ? enrollment.participantIdentifier || ''
        : student.enrollmentNo,
      name: student.name,
    }];
  });
  return {
    ...classOutput(classRecord, students.length),
    students,
  };
}

export async function findExistingStudentEnrollmentNumbers(enrollmentNumbers: string[]) {
  const normalizedEnrollmentNumbers = Array.from(
    new Set(enrollmentNumbers.map((enrollmentNo) => enrollmentNo.trim().toUpperCase()))
  );
  const students = await Student.find({
    enrollmentNo: { $in: normalizedEnrollmentNumbers },
    isActive: true,
  })
    .select('enrollmentNo')
    .lean();
  return students.map((student) => student.enrollmentNo);
}

export async function createClass(input: NewClassInput, createdBy: string) {
  const teacherIds = input.teacherIds.map((id) => new Types.ObjectId(id));
  const subjectIds = input.subjectIds.map((id) => new Types.ObjectId(id));
  const validTeachers = await User.countDocuments({
    _id: { $in: teacherIds },
    role: 'TEACHER',
    isActive: true,
  });
  if (validTeachers !== new Set(input.teacherIds).size) {
    throw new Error('One or more selected teachers are unavailable.');
  }
  if (subjectIds.length > 0) {
    const validSubjects = await Subject.countDocuments({
      _id: { $in: subjectIds },
      branch: input.branch,
      semester: input.semester,
      academicYear: input.academicYear,
      isActive: true,
    });
    if (validSubjects !== new Set(input.subjectIds).size) {
      throw new Error('One or more selected subjects do not match this class.');
    }
  }

  const dbSession = await mongoose.startSession();
  let createdClassId: Types.ObjectId | null = null;
  try {
    await dbSession.withTransaction(async () => {
      const [classRecord] = await AcademicClass.create(
        [
          {
            kind: input.kind || 'CLASS',
            collegeName: input.collegeName,
            branch: input.branch,
            semester: input.semester,
            section: input.kind === 'EVENT' ? `EVENT-${new Types.ObjectId().toString()}` : input.section,
            academicYear: input.academicYear,
            eventName: input.eventName,
            eventDescription: input.eventDescription,
            eventDate: input.eventDate,
            venue: input.venue,
            participantIdentifierLabel: input.participantIdentifierLabel,
            teacherIds,
            subjectIds,
            createdBy: new Types.ObjectId(createdBy),
            isActive: true,
            geofencing: input.geofencing,
          }],
        { session: dbSession }
      );
      createdClassId = classRecord._id;

      if (input.students.length > 0) {
        const studentFields: StudentFields[] = input.students.map((student) => {
          const internalEnrollmentNo = input.kind === 'EVENT'
            ? `EVENT-${classRecord._id}-${randomUUID()}`
            : student.enrollmentNo || '';
          return {
          ...student,
          rollNumber: input.kind === 'EVENT' ? internalEnrollmentNo : student.rollNumber,
          enrollmentNo: internalEnrollmentNo,
          branch: input.branch,
          semester: input.semester,
          section: input.section,
          academicYear: input.academicYear,
          isActive: true,
          };
        });
        const students = await Student.insertMany(studentFields, { session: dbSession });
        await Enrollment.insertMany(
          students.map((student, index) => ({
            classId: classRecord._id,
            studentId: student._id,
            isActive: true,
            ...(input.kind === 'EVENT'
              ? {
                  participantIdentifier: input.students[index].participantIdentifier,
                  participantIdentifierKey: input.students[index].participantIdentifier?.trim().toLowerCase(),
                }
              : {}),
          })),
          { session: dbSession }
        );
      }
    });
  } finally {
    await dbSession.endSession();
  }
  if (!createdClassId) throw new Error('Class creation did not complete.');
  return String(createdClassId);
}

export async function addStudentToClass(classId: string, input: NewClassStudent) {
  if (!Types.ObjectId.isValid(classId)) return null;
  const dbSession = await mongoose.startSession();
  let studentId: Types.ObjectId | null = null;
  try {
    await dbSession.withTransaction(async () => {
      const classRecord = await AcademicClass.findOne({
        _id: classId,
        isActive: true,
      }).session(dbSession);
      if (!classRecord) return;
      const eventIdentifier = input.participantIdentifier?.trim();
      const eventIdentifierKey = eventIdentifier?.toLowerCase();
      if (classRecord.kind === 'EVENT' && !eventIdentifier) {
        throw new Error('An event participant identifier is required.');
      }
      if (classRecord.kind !== 'EVENT' && !input.enrollmentNo) {
        throw new Error('An enrollment number is required.');
      }
      const internalEnrollmentNo = classRecord.kind === 'EVENT'
        ? `EVENT-${classRecord._id}-${randomUUID()}`
        : input.enrollmentNo || '';
      const [student] = await Student.create(
        [
          {
            ...input,
            rollNumber: internalEnrollmentNo,
            enrollmentNo: internalEnrollmentNo,
            branch: classRecord.branch,
            semester: classRecord.semester,
            section: classRecord.section,
            academicYear: classRecord.academicYear,
            isActive: true,
          }],
        { session: dbSession }
      );
      await Enrollment.create(
        [{
          classId: classRecord._id,
          studentId: student._id,
          isActive: true,
          ...(classRecord.kind === 'EVENT'
            ? {
                participantIdentifier: eventIdentifier,
                participantIdentifierKey: eventIdentifierKey,
              }
            : {}),
        }],
        { session: dbSession }
      );
      studentId = student._id;
    });
  } finally {
    await dbSession.endSession();
  }
  return studentId ? String(studentId) : null;
}

export async function updateClass(
  classId: string,
  actorId: string,
  actorRole: 'SUPER_ADMIN' | 'TEACHER',
  input: {
    collegeName?: string;
    branch?: string;
    semester?: string;
    section?: string;
    academicYear?: string;
    subjectIds?: string[];
    geofencing?: {
      enabled: boolean;
      shape?: 'CIRCLE' | 'POLYGON';
      latitude?: number;
      longitude?: number;
      points?: GeofencePoint[];
      radius: number;
    };
  }
) {
  if (!Types.ObjectId.isValid(classId)) return null;
  const filter: Record<string, unknown> = { _id: classId, isActive: true };
  if (actorRole === 'TEACHER') {
    filter.teacherIds = new Types.ObjectId(actorId);
  }
  const classRecord = await AcademicClass.findOne(filter);
  if (!classRecord) return null;

  if (input.subjectIds) {
    const subjectIds = input.subjectIds.map((id) => new Types.ObjectId(id));
    const branch = input.branch ?? classRecord.branch;
    const semester = input.semester ?? classRecord.semester;
    const academicYear = input.academicYear ?? classRecord.academicYear;
    const validSubjects = await Subject.countDocuments({
      _id: { $in: subjectIds },
      branch,
      semester,
      academicYear,
      isActive: true,
    });
    if (validSubjects !== new Set(input.subjectIds).size) {
      throw new Error('One or more selected subjects do not match this class.');
    }
  }

  const geofencingChanged = input.geofencing
    ? Boolean(classRecord.geofencing?.enabled) !== input.geofencing.enabled ||
      (classRecord.geofencing?.shape ?? (classRecord.geofencing?.points ? 'POLYGON' : 'CIRCLE')) !==
        (input.geofencing.shape ?? (input.geofencing.points ? 'POLYGON' : 'CIRCLE')) ||
      (classRecord.geofencing?.latitude ?? null) !== (input.geofencing.latitude ?? null) ||
      (classRecord.geofencing?.longitude ?? null) !== (input.geofencing.longitude ?? null) ||
      JSON.stringify(classRecord.geofencing?.points ?? []) !== JSON.stringify(input.geofencing.points ?? []) ||
      (classRecord.geofencing?.radius ?? 50) !== input.geofencing.radius
    : false;
  if (geofencingChanged) {
    const activeSession = await AttendanceSession.exists({
      classId: classRecord._id,
      status: 'ACTIVE',
      expiresAt: { $gt: new Date() },
    });
    if (activeSession) {
      throw new Error('Location or geofence changes require confirmation while an attendance session is active.');
    }
  }

  const next = {
    ...(input.collegeName !== undefined ? { collegeName: input.collegeName } : {}),
    ...(input.branch !== undefined ? { branch: input.branch } : {}),
    ...(input.semester !== undefined ? { semester: input.semester } : {}),
    ...(input.section !== undefined ? { section: input.section } : {}),
    ...(input.academicYear !== undefined ? { academicYear: input.academicYear } : {}),
    ...(input.subjectIds
      ? { subjectIds: input.subjectIds.map((id) => new Types.ObjectId(id)) }
      : {}),
  };

  const duplicate = await AcademicClass.exists({
    _id: { $ne: classRecord._id },
    isActive: true,
    branch: next.branch ?? classRecord.branch,
    semester: next.semester ?? classRecord.semester,
    section: next.section ?? classRecord.section,
    academicYear: next.academicYear ?? classRecord.academicYear,
  });
  if (duplicate) {
    throw new Error('Another active class already uses this branch, semester, section, and academic year.');
  }

  Object.assign(classRecord, next);
  if (input.geofencing) {
    const now = new Date();
    const shape = input.geofencing.shape ?? (input.geofencing.points ? 'POLYGON' : 'CIRCLE');
    classRecord.geofencing = {
      enabled: input.geofencing.enabled,
      shape,
      latitude: input.geofencing.enabled && shape === 'CIRCLE'
        ? input.geofencing.latitude
        : undefined,
      longitude: input.geofencing.enabled && shape === 'CIRCLE'
        ? input.geofencing.longitude
        : undefined,
      points: input.geofencing.enabled && shape === 'POLYGON'
        ? input.geofencing.points
        : undefined,
      radius: input.geofencing.enabled ? input.geofencing.radius : 50,
      createdAt: classRecord.geofencing?.createdAt || now,
      updatedAt: now,
    };
  }
  await classRecord.save();
  return classOutput(
    classRecord,
    await Enrollment.countDocuments({ classId: classRecord._id, isActive: true })
  );
}

export async function updateClassGeofencing(
  classId: string,
  actorId: string,
  actorRole: 'SUPER_ADMIN' | 'TEACHER',
  geofencing: {
    enabled: boolean;
    shape?: 'CIRCLE' | 'POLYGON';
    latitude?: number;
    longitude?: number;
    points?: GeofencePoint[];
    radius: number;
  }
) {
  if (!Types.ObjectId.isValid(classId)) return null;
  const filter: Record<string, unknown> = { _id: classId, isActive: true };
  if (actorRole === 'TEACHER') {
    filter.teacherIds = new Types.ObjectId(actorId);
  }
  const classRecord = await AcademicClass.findOne(filter);
  if (!classRecord) return null;

  const activeSession = await AttendanceSession.exists({
    classId: classRecord._id,
    status: 'ACTIVE',
    expiresAt: { $gt: new Date() },
  });
  if (activeSession) {
    throw new Error('Geofence settings cannot be changed while an attendance session is active.');
  }

  const now = new Date();
  const shape = geofencing.shape ?? (geofencing.points ? 'POLYGON' : 'CIRCLE');
  classRecord.geofencing = {
    enabled: geofencing.enabled,
    shape,
    latitude: geofencing.enabled && shape === 'CIRCLE'
      ? geofencing.latitude
      : undefined,
    longitude: geofencing.enabled && shape === 'CIRCLE'
      ? geofencing.longitude
      : undefined,
    points: geofencing.enabled && shape === 'POLYGON'
      ? geofencing.points
      : undefined,
    radius: geofencing.enabled ? geofencing.radius : 50,
    createdAt: classRecord.geofencing?.createdAt || now,
    updatedAt: now,
  };
  await classRecord.save();
  return classOutput(classRecord, await Enrollment.countDocuments({ classId: classRecord._id, isActive: true }));
}

export async function removeStudentFromClass(classId: string, studentId: string) {
  if (!Types.ObjectId.isValid(classId) || !Types.ObjectId.isValid(studentId)) return false;
  const dbSession = await mongoose.startSession();
  let removed = false;
  try {
    await dbSession.withTransaction(async () => {
      const enrollment = await Enrollment.findOneAndUpdate(
        { classId, studentId, isActive: true },
        { $set: { isActive: false } },
        { new: true, session: dbSession }
      );
      if (!enrollment) return;
      const remainingEnrollments = await Enrollment.countDocuments({
        studentId,
        isActive: true,
      }).session(dbSession);
      if (remainingEnrollments === 0) {
        const revokedAt = new Date();
        await Student.updateOne(
          { _id: studentId },
          { $set: { isActive: false } },
          { session: dbSession }
        );
        await StudentDevice.updateMany(
          { studentId, isActive: true },
          { $set: { isActive: false, revokedAt } },
          { session: dbSession }
        );
      }
      removed = true;
    });
  } finally {
    await dbSession.endSession();
  }
  return removed;
}

export async function deactivateClass(classId: string) {
  if (!Types.ObjectId.isValid(classId)) return false;
  const dbSession = await mongoose.startSession();
  let deactivated = false;
  try {
    await dbSession.withTransaction(async () => {
      const classRecord = await AcademicClass.findOneAndUpdate(
        { _id: classId, isActive: true },
        { $set: { isActive: false } },
        { new: true, session: dbSession }
      );
      if (!classRecord) return;

      const studentIds = await Enrollment.distinct('studentId', {
        classId: classRecord._id,
        isActive: true,
      }).session(dbSession);
      await Enrollment.updateMany(
        { classId: classRecord._id, isActive: true },
        { $set: { isActive: false } },
        { session: dbSession }
      );
      if (studentIds.length > 0) {
        const stillEnrolledIds = await Enrollment.distinct('studentId', {
          studentId: { $in: studentIds },
          isActive: true,
        }).session(dbSession);
        const revokedAt = new Date();
        await Student.updateMany(
          { _id: { $in: studentIds, $nin: stillEnrolledIds } },
          { $set: { isActive: false } },
          { session: dbSession }
        );
        await StudentDevice.updateMany(
          { studentId: { $in: studentIds, $nin: stillEnrolledIds }, isActive: true },
          { $set: { isActive: false, revokedAt } },
          { session: dbSession }
        );
      }
      deactivated = true;
    });
  } finally {
    await dbSession.endSession();
  }
  return deactivated;
}
