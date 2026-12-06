import mongoose, { Types } from 'mongoose';
import { AcademicClass, AcademicClassFields } from '../models/AcademicClass';
import { Enrollment } from '../models/Enrollment';
import { Student, StudentFields } from '../models/Student';
import { Subject, SubjectFields } from '../models/Subject';
import { User, UserFields } from '../models/User';
import { AttendanceSession } from '../models/AttendanceSession';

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
  enrollmentNo: string;
  name: string;
  email?: string;
  mobileNumber?: string;
}

export interface NewClassInput {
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
    latitude?: number;
    longitude?: number;
    radius: number;
  };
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
    collegeName: classRecord.collegeName,
    branch: classRecord.branch,
    semester: classRecord.semester,
    section: classRecord.section,
    academicYear: classRecord.academicYear,
    teachers,
    subjects,
    totalStudents,
    isActive: classRecord.isActive,
    geofencing: classRecord.geofencing
      ? {
          enabled: Boolean(classRecord.geofencing.enabled),
          latitude: classRecord.geofencing.latitude,
          longitude: classRecord.geofencing.longitude,
          radius: classRecord.geofencing.radius ?? 50,
        }
      : { enabled: false, radius: 50 },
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
      enrollmentNo: student.enrollmentNo,
      name: student.name,
    }];
  });
  return {
    ...classOutput(classRecord, students.length),
    students,
  };
}

export async function findUnavailableStudentEnrollmentNumbers(enrollmentNumbers: string[]) {
  const normalizedEnrollmentNumbers = Array.from(
    new Set(enrollmentNumbers.map((enrollmentNo) => enrollmentNo.trim().toUpperCase()))
  );
  const students = await Student.find({
    enrollmentNo: { $in: normalizedEnrollmentNumbers },
    isActive: false,
  })
    .select('enrollmentNo')
    .lean();
  return students.map((student) => student.enrollmentNo);
}

function studentMatchesClassPlacement(
  student: StudentFields,
  classRecord: Pick<AcademicClassFields, 'branch' | 'semester' | 'section' | 'academicYear'>
) {
  return (
    student.branch === classRecord.branch &&
    student.semester === classRecord.semester &&
    student.section === classRecord.section &&
    student.academicYear === classRecord.academicYear
  );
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
            collegeName: input.collegeName,
            branch: input.branch,
            semester: input.semester,
            section: input.section,
            academicYear: input.academicYear,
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
        const existingStudents = await Student.find({
          enrollmentNo: { $in: input.students.map((student) => student.enrollmentNo) },
        }).session(dbSession);
        const disabledStudent = existingStudents.find((student) => !student.isActive);
        if (disabledStudent) {
          throw new Error(
            `Student registration ${disabledStudent.enrollmentNo} is disabled. Reactivate it before enrollment.`
          );
        }
        const studentsByEnrollment = new Map(
          existingStudents
            .filter((student) => student.isActive)
            .map((student) => [student.enrollmentNo, student] as const)
        );
        const newStudentFields: StudentFields[] = input.students
          .filter((student) => !studentsByEnrollment.has(student.enrollmentNo))
          .map((student) => ({
            ...student,
            branch: input.branch,
            semester: input.semester,
            section: input.section,
            academicYear: input.academicYear,
            isActive: true,
            portalAccessEnabled: false,
            studentDeviceRebindAllowed: true,
          }));
        const newStudents = newStudentFields.length > 0
          ? await Student.insertMany(newStudentFields, { session: dbSession })
          : [];
        for (const student of newStudents) {
          studentsByEnrollment.set(student.enrollmentNo, student);
        }
        const studentIds = input.students.map(({ enrollmentNo }) => {
          const student = studentsByEnrollment.get(enrollmentNo);
          if (!student) throw new Error('Student registration could not be resolved.');
          if (!student.isActive) {
            throw new Error(`Student registration ${enrollmentNo} is disabled. Reactivate it before enrollment.`);
          }
          if (!studentMatchesClassPlacement(student, classRecord)) {
            throw new Error(`Student ${enrollmentNo} is registered under a different academic placement.`);
          }
          return student._id;
        });
        await Enrollment.insertMany(
          studentIds.map((studentId) => ({
            classId: classRecord._id,
            studentId,
            isActive: true,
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
  let addedStudent: {
    id: string;
    name: string;
    enrollmentNo: string;
    rollNumber: string;
  } | null = null;
  try {
    addedStudent = (await dbSession.withTransaction(async () => {
      const classRecord = await AcademicClass.findOne({
        _id: classId,
        isActive: true,
      }).session(dbSession);
      if (!classRecord) return null;

      const matchingStudents = await Student.find({
        enrollmentNo: input.enrollmentNo,
      }).session(dbSession);
      if (matchingStudents.some((matchingStudent) => !matchingStudent.isActive)) {
        throw new Error(`Student registration ${input.enrollmentNo} is disabled. Reactivate it before enrollment.`);
      }
      let student = matchingStudents.find((matchingStudent) => matchingStudent.isActive) || null;
      if (student && !studentMatchesClassPlacement(student, classRecord)) {
        throw new Error(`Student ${input.enrollmentNo} is registered under a different academic placement.`);
      }
      if (!student) {
        const [createdStudent] = await Student.create(
          [
            {
              ...input,
              branch: classRecord.branch,
              semester: classRecord.semester,
              section: classRecord.section,
              academicYear: classRecord.academicYear,
              isActive: true,
              portalAccessEnabled: false,
              studentDeviceRebindAllowed: true,
            }],
          { session: dbSession }
        );
        student = createdStudent;
      }

      const existingEnrollment = await Enrollment.findOne({
        classId: classRecord._id,
        studentId: student._id,
      }).session(dbSession);
      if (existingEnrollment?.isActive) {
        throw new Error('Student is already enrolled in this class.');
      }
      if (existingEnrollment) {
        existingEnrollment.isActive = true;
        await existingEnrollment.save({ session: dbSession });
      } else {
        await Enrollment.create(
          [{ classId: classRecord._id, studentId: student._id, isActive: true }],
          { session: dbSession }
        );
      }
      return {
        id: String(student._id),
        name: student.name,
        enrollmentNo: student.enrollmentNo,
        rollNumber: student.rollNumber,
      };
    })) ?? null;
  } finally {
    await dbSession.endSession();
  }
  return addedStudent;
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
      latitude?: number;
      longitude?: number;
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
      (classRecord.geofencing?.latitude ?? null) !== (input.geofencing.latitude ?? null) ||
      (classRecord.geofencing?.longitude ?? null) !== (input.geofencing.longitude ?? null) ||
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
    classRecord.geofencing = {
      enabled: input.geofencing.enabled,
      latitude: input.geofencing.enabled ? input.geofencing.latitude : undefined,
      longitude: input.geofencing.enabled ? input.geofencing.longitude : undefined,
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
  geofencing: { enabled: boolean; latitude?: number; longitude?: number; radius: number }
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
  classRecord.geofencing = {
    enabled: geofencing.enabled,
    latitude: geofencing.enabled ? geofencing.latitude : undefined,
    longitude: geofencing.enabled ? geofencing.longitude : undefined,
    radius: geofencing.enabled ? geofencing.radius : 50,
    createdAt: classRecord.geofencing?.createdAt || now,
    updatedAt: now,
  };
  await classRecord.save();
  return classOutput(classRecord, await Enrollment.countDocuments({ classId: classRecord._id, isActive: true }));
}

export async function removeStudentFromClass(classId: string, studentId: string) {
  if (!Types.ObjectId.isValid(classId) || !Types.ObjectId.isValid(studentId)) return false;
  const enrollment = await Enrollment.findOneAndUpdate(
    { classId, studentId, isActive: true },
    { $set: { isActive: false } },
    { new: true }
  );
  if (!enrollment) return false;
  const remainingEnrollments = await Enrollment.countDocuments({
    studentId,
    isActive: true,
  });
  if (remainingEnrollments === 0) {
    await Student.updateOne({ _id: studentId }, { $set: { isActive: false } });
  }
  return true;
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
        await Student.updateMany(
          { _id: { $in: studentIds, $nin: stillEnrolledIds } },
          { $set: { isActive: false } },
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
