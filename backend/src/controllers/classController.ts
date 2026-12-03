import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { AuthenticatedRequest } from '../middleware/auth';
import { objectIdParamSchema, parseRouteParam } from '../middleware/routeParams';
import {
  addStudentToClass,
  bulkAddStudentsToClass,
  createClass,
  deactivateClass,
  findExistingStudentEnrollments,
  getClassForUser,
  listClassesForUser,
  removeStudentFromClass,
} from '../services/classService';

const studentSchema = z.object({
  enrollmentNo: z.string().trim().toUpperCase().min(1).max(120),
  name: z.string().trim().toUpperCase().min(2).max(120),
  email: z.string().trim().email().max(254).optional(),
  mobileNumber: z.string().trim().max(30).optional(),
});

const createClassSchema = z.object({
  collegeName: z.string().trim().min(2).max(160),
  branch: z.string().trim().toUpperCase().min(1).max(120),
  semester: z.string().trim().toUpperCase().min(1).max(40),
  section: z.string().trim().min(1).max(40),
  academicYear: z.string().trim().min(4).max(20),
  subjectIds: z.array(z.string().regex(/^[a-f\d]{24}$/i)).max(100).default([]),
  students: z.array(studentSchema).max(1000).default([]),
}).superRefine((input, context) => {
  const enrollments = input.students.map((student) => student.enrollmentNo.toLowerCase());
  if (new Set(enrollments).size !== enrollments.length) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['students'],
      message: 'Enrollment numbers must be unique.',
    });
  }
});

export async function listClassesHandler(req: AuthenticatedRequest, res: Response) {
  if (!req.auth) {
    res.status(401).json({ success: false, message: 'Authentication required.' });
    return;
  }
  const canViewAllClasses = req.auth.role === 'SUPER_ADMIN' || req.auth.role === 'TEACHER';
  res.json({
    success: true,
    classes: await listClassesForUser(req.auth.userId, canViewAllClasses),
  });
}

export async function getClassHandler(req: AuthenticatedRequest, res: Response) {
  if (!req.auth) {
    res.status(401).json({ success: false, message: 'Authentication required.' });
    return;
  }
  const classId = parseRouteParam(
    req,
    res,
    'classId',
    objectIdParamSchema,
    'Invalid class ID.'
  );
  if (!classId) return;
  const classRecord = await getClassForUser(
    classId,
    req.auth.userId,
    req.auth.role === 'SUPER_ADMIN' || req.auth.role === 'TEACHER'
  );
  if (!classRecord) {
    res.status(404).json({ success: false, message: 'Class not found.' });
    return;
  }
  res.json({ success: true, class: classRecord });
}

export async function createClassHandler(req: AuthenticatedRequest, res: Response) {
  const input = createClassSchema.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({
      success: false,
      message: 'Provide valid class details and unique students.',
      errors: input.error.flatten().fieldErrors,
    });
    return;
  }
  if (!req.auth || !Types.ObjectId.isValid(req.auth.userId)) {
    res.status(401).json({ success: false, message: 'A database-backed administrator session is required.' });
    return;
  }
  try {
    const classId = await createClass(
      {
        ...input.data,
        teacherIds: [],
        students: input.data.students.map((student) => ({
          ...student,
          rollNumber: student.enrollmentNo,
        })),
      },
      req.auth.userId
    );
    res.status(201).json({ success: true, classId });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
      res.status(409).json({
        success: false,
        message: 'An active class or student with this enrollment number already exists.',
      });
      return;
    }
    if (error instanceof Error && error.message.includes('selected')) {
      res.status(400).json({ success: false, message: error.message });
      return;
    }
    throw error;
  }
}

export async function addStudentHandler(req: Request, res: Response) {
  const classId = parseRouteParam(
    req,
    res,
    'classId',
    objectIdParamSchema,
    'Invalid class ID.'
  );
  if (!classId) return;
  const input = studentSchema.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ success: false, message: 'Provide valid student details.' });
    return;
  }
  try {
    const studentId = await addStudentToClass(classId, {
      ...input.data,
      rollNumber: input.data.enrollmentNo,
    });
    if (!studentId) {
      res.status(404).json({ success: false, message: 'Class not found.' });
      return;
    }
    res.status(201).json({ success: true, studentId });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
      res.status(409).json({
        success: false,
        message: 'This enrollment number is already registered.',
      });
      return;
    }
    throw error;
  }
}

const bulkStudentSchema = studentSchema.extend({
  rowNumber: z.number().int().positive(),
});

export async function previewStudentImportHandler(req: AuthenticatedRequest, res: Response) {
  const input = z.object({
    enrollmentNumbers: z.array(z.string().trim().min(1).max(120)).max(1000),
  }).safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ success: false, message: 'Provide up to 1000 valid enrollment numbers.' });
    return;
  }
  const duplicates = await findExistingStudentEnrollments(input.data.enrollmentNumbers);
  res.json({ success: true, duplicateEnrollmentNumbers: duplicates });
}

export async function bulkAddStudentsHandler(req: Request, res: Response) {
  const classId = parseRouteParam(
    req,
    res,
    'classId',
    objectIdParamSchema,
    'Invalid class ID.'
  );
  if (!classId) return;

  const rawStudents: unknown = req.body && typeof req.body === 'object'
    ? (req.body as { students?: unknown }).students
    : undefined;
  if (!Array.isArray(rawStudents) || rawStudents.length > 1000) {
    res.status(400).json({ success: false, message: 'Provide up to 1000 student records.' });
    return;
  }

  const validStudents: Array<z.infer<typeof bulkStudentSchema>> = [];
  const invalidRecords: Array<{
    rowNumber: number;
    enrollmentNo: string;
    name: string;
    status: 'INVALID';
    reason: string;
  }> = [];
  rawStudents.forEach((value, index) => {
    const parsed = bulkStudentSchema.safeParse(value);
    if (parsed.success) {
      validStudents.push(parsed.data);
      return;
    }

    const record = typeof value === 'object' && value !== null
      ? value as Record<string, unknown>
      : {};
    invalidRecords.push({
      rowNumber: typeof record.rowNumber === 'number' ? record.rowNumber : index + 2,
      enrollmentNo: typeof record.enrollmentNo === 'string' ? record.enrollmentNo : '',
      name: typeof record.name === 'string' ? record.name : '',
      status: 'INVALID',
      reason: parsed.error.issues.map((issue) => issue.message).join('; '),
    });
  });

  const result = await bulkAddStudentsToClass(classId, validStudents);
  if (!result) {
    res.status(404).json({ success: false, message: 'Class not found.' });
    return;
  }
  const records = [...result.records, ...invalidRecords].sort((left, right) => left.rowNumber - right.rowNumber);
  const successful = result.imported.length;
  const duplicatesSkipped = records.filter((record) => record.status === 'DUPLICATE').length;
  const invalidRejected = invalidRecords.length;
  const failed = records.filter((record) => record.status === 'FAILED').length;
  res.status(201).json({
    success: true,
    imported: result.imported,
    records,
    summary: {
      successful,
      duplicatesSkipped,
      invalidRejected,
      failed,
    },
  });
}

export async function removeStudentHandler(req: Request, res: Response) {
  const classId = parseRouteParam(
    req,
    res,
    'classId',
    objectIdParamSchema,
    'Invalid class ID.'
  );
  if (!classId) return;
  const studentId = parseRouteParam(
    req,
    res,
    'studentId',
    objectIdParamSchema,
    'Invalid student ID.'
  );
  if (!studentId) return;
  const removed = await removeStudentFromClass(classId, studentId);
  if (!removed) {
    res.status(404).json({ success: false, message: 'Student enrollment not found.' });
    return;
  }
  res.json({ success: true });
}

export async function deleteClassHandler(req: Request, res: Response) {
  const classId = parseRouteParam(
    req,
    res,
    'classId',
    objectIdParamSchema,
    'Invalid class ID.'
  );
  if (!classId) return;
  const deleted = await deactivateClass(classId);
  if (!deleted) {
    res.status(404).json({ success: false, message: 'Class not found.' });
    return;
  }
  res.json({ success: true });
}
