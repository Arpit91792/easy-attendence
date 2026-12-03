import mongoose, { Types } from 'mongoose';
import { AcademicClass, AcademicClassFields } from '../models/AcademicClass';
import { Enrollment } from '../models/Enrollment';
import { Student, StudentFields } from '../models/Student';
import { Subject, SubjectFields } from '../models/Subject';
import { User, UserFields } from '../models/User';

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

export interface BulkStudentImportRecord {
  enrollmentNo: string;
  name: string;
  email?: string;
  mobileNumber?: string;
  rowNumber: number;
}

export interface BulkStudentImportResult {
  imported: Array<{
    id: string;
    enrollmentNo: string;
    name: string;
    rollNumber: string;
  }>;
  records: Array<{
    rowNumber: number;
    enrollmentNo: string;
    name: string;
    status: 'IMPORTED' | 'DUPLICATE' | 'INVALID' | 'FAILED';
    reason?: string;
  }>;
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
          }],
        { session: dbSession }
      );
      createdClassId = classRecord._id;

      if (input.students.length > 0) {
        const studentFields: StudentFields[] = input.students.map((student) => ({
          ...student,
          branch: input.branch,
          semester: input.semester,
          section: input.section,
          academicYear: input.academicYear,
          isActive: true,
        }));
        const students = await Student.insertMany(studentFields, { session: dbSession });
        await Enrollment.insertMany(
          students.map((student) => ({
            classId: classRecord._id,
            studentId: student._id,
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
  let studentId: Types.ObjectId | null = null;
  try {
    await dbSession.withTransaction(async () => {
      const classRecord = await AcademicClass.findOne({
        _id: classId,
        isActive: true,
      }).session(dbSession);
      if (!classRecord) return;

      const [student] = await Student.create(
        [
          {
            ...input,
            branch: classRecord.branch,
            semester: classRecord.semester,
            section: classRecord.section,
            academicYear: classRecord.academicYear,
            isActive: true,
          }],
        { session: dbSession }
      );
      await Enrollment.create(
        [{ classId: classRecord._id, studentId: student._id, isActive: true }],
        { session: dbSession }
      );
      studentId = student._id;
    });
  } finally {
    await dbSession.endSession();
  }
  return studentId ? String(studentId) : null;
}

export async function findExistingStudentEnrollments(enrollmentNumbers: string[]) {
  const normalized = [...new Set(enrollmentNumbers.map((value) => value.trim().toUpperCase()))];
  if (normalized.length === 0) return [];
  const students = await Student.find({
    enrollmentNo: { $in: normalized },
    isActive: true,
  }).select('enrollmentNo').lean();
  return students.map((student) => student.enrollmentNo);
}

function insertedDocuments<T>(error: unknown): T[] {
  if (typeof error !== 'object' || error === null || !('insertedDocs' in error)) return [];
  const documents = error.insertedDocs;
  return Array.isArray(documents) ? documents as T[] : [];
}

function bulkWriteReason(error: unknown) {
  if (error instanceof Error) return error.message;
  return 'The database could not save this record.';
}

function isDuplicateWriteError(error: unknown, index: number) {
  if (typeof error !== 'object' || error === null || !('writeErrors' in error)) return false;
  const writeErrors = error.writeErrors;
  if (!Array.isArray(writeErrors)) return false;
  return writeErrors.some((writeError: unknown) => (
    typeof writeError === 'object'
    && writeError !== null
    && 'index' in writeError
    && 'code' in writeError
    && writeError.index === index
    && writeError.code === 11000
  ));
}

export async function bulkAddStudentsToClass(
  classId: string,
  input: BulkStudentImportRecord[]
): Promise<BulkStudentImportResult | null> {
  if (!Types.ObjectId.isValid(classId)) return null;
  const classRecord = await AcademicClass.findOne({ _id: classId, isActive: true }).lean();
  if (!classRecord) return null;

  const records = new Map<number, BulkStudentImportResult['records'][number]>();
  const firstByEnrollment = new Map<string, number>();
  const uniqueRecords: BulkStudentImportRecord[] = [];

  for (const record of input) {
    const enrollmentNo = record.enrollmentNo.trim().toUpperCase();
    const name = record.name.trim().toUpperCase();
    const normalizedRecord = { ...record, enrollmentNo, name };
    const firstRow = firstByEnrollment.get(enrollmentNo);
    if (firstRow !== undefined) {
      records.set(record.rowNumber, {
        rowNumber: record.rowNumber,
        enrollmentNo,
        name,
        status: 'DUPLICATE',
        reason: `Duplicate enrollment number in this import (first seen on row ${firstRow}).`,
      });
      continue;
    }
    firstByEnrollment.set(enrollmentNo, record.rowNumber);
    uniqueRecords.push(normalizedRecord);
  }

  const existingEnrollments = new Set(
    await findExistingStudentEnrollments(uniqueRecords.map((record) => record.enrollmentNo))
  );
  const newRecords = uniqueRecords.filter((record) => {
    if (!existingEnrollments.has(record.enrollmentNo)) return true;
    records.set(record.rowNumber, {
      rowNumber: record.rowNumber,
      enrollmentNo: record.enrollmentNo,
      name: record.name,
      status: 'DUPLICATE',
      reason: 'Enrollment number is already registered to an active student.',
    });
    return false;
  });

  if (newRecords.length === 0) {
    return { imported: [], records: input.map((record) => records.get(record.rowNumber)!).filter(Boolean) };
  }

  let createdStudents: Array<{
    _id: Types.ObjectId;
    enrollmentNo: string;
    name: string;
    rollNumber: string;
  }> = [];
  let studentInsertError: unknown;
  try {
    createdStudents = await Student.insertMany(
      newRecords.map((record) => ({
        rollNumber: record.enrollmentNo,
        enrollmentNo: record.enrollmentNo,
        name: record.name,
        ...(record.email ? { email: record.email.trim().toLowerCase() } : {}),
        ...(record.mobileNumber ? { mobileNumber: record.mobileNumber.trim() } : {}),
        branch: classRecord.branch,
        semester: classRecord.semester,
        section: classRecord.section,
        academicYear: classRecord.academicYear,
        isActive: true,
      })),
      { ordered: false }
    );
  } catch (error) {
    studentInsertError = error;
    createdStudents = insertedDocuments<{
      _id: Types.ObjectId;
      enrollmentNo: string;
      name: string;
      rollNumber: string;
    }>(error);
  }

  const createdByEnrollment = new Map(createdStudents.map((student) => [student.enrollmentNo, student]));
  const createdRows = newRecords.filter((record) => createdByEnrollment.has(record.enrollmentNo));
  let createdEnrollments: Array<{ studentId: Types.ObjectId }> = [];
  let enrollmentInsertError: unknown;

  try {
    createdEnrollments = await Enrollment.insertMany(
      createdRows.map((record) => {
        const student = createdByEnrollment.get(record.enrollmentNo);
        if (!student) throw new Error('An inserted student could not be matched to its enrollment number.');
        return { classId: classRecord._id, studentId: student._id, isActive: true };
      }),
      { ordered: false }
    );
  } catch (error) {
    enrollmentInsertError = error;
    createdEnrollments = insertedDocuments<{ studentId: Types.ObjectId }>(error);
  }

  const enrolledStudentIds = new Set(createdEnrollments.map((entry) => String(entry.studentId)));
  if (createdStudents.length > 0) {
    const persistedEnrollments = await Enrollment.find({
      classId: classRecord._id,
      studentId: { $in: createdStudents.map((student) => student._id) },
      isActive: true,
    }).select('studentId').lean();
    for (const entry of persistedEnrollments) enrolledStudentIds.add(String(entry.studentId));
  }

  const orphanedStudents = createdStudents.filter(
    (student) => !enrolledStudentIds.has(String(student._id))
  );
  if (orphanedStudents.length > 0) {
    const cleanup = await Student.updateMany(
      { _id: { $in: orphanedStudents.map((student) => student._id) } },
      { $set: { isActive: false } }
    );
    if (cleanup.matchedCount !== orphanedStudents.length) {
      throw new Error('Some incomplete student imports could not be deactivated.');
    }
  }

  const imported: BulkStudentImportResult['imported'] = [];
  for (const record of newRecords) {
    const student = createdByEnrollment.get(record.enrollmentNo);
    if (!student) {
      const sourceIndex = newRecords.indexOf(record);
      const duplicate = isDuplicateWriteError(studentInsertError, sourceIndex);
      records.set(record.rowNumber, {
        rowNumber: record.rowNumber,
        enrollmentNo: record.enrollmentNo,
        name: record.name,
        status: duplicate ? 'DUPLICATE' : 'FAILED',
        reason: duplicate
          ? 'Enrollment number was registered by another request during import.'
          : bulkWriteReason(studentInsertError || new Error('Student was not inserted.')),
      });
      continue;
    }

    if (!enrolledStudentIds.has(String(student._id))) {
      records.set(record.rowNumber, {
        rowNumber: record.rowNumber,
        enrollmentNo: record.enrollmentNo,
        name: record.name,
        status: 'FAILED',
        reason: bulkWriteReason(enrollmentInsertError || new Error('Student enrollment was not saved.')),
      });
      continue;
    }

    imported.push({
      id: String(student._id),
      enrollmentNo: student.enrollmentNo,
      name: student.name,
      rollNumber: student.rollNumber,
    });
    records.set(record.rowNumber, {
      rowNumber: record.rowNumber,
      enrollmentNo: record.enrollmentNo,
      name: record.name,
      status: 'IMPORTED',
    });
  }

  return {
    imported,
    records: input.map((record) => records.get(record.rowNumber)!).filter(Boolean),
  };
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
