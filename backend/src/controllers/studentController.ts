import { Request, Response } from 'express';
import { HydratedDocument, Types } from 'mongoose';
import { z } from 'zod';
import { objectIdParamSchema, parseRouteParam } from '../middleware/routeParams';
import { Student, StudentFields } from '../models/Student';

const optionalEmail = z.preprocess(
  (value) => value === '' ? undefined : value,
  z.string().trim().email().max(254).optional()
);
const optionalMobile = z.preprocess(
  (value) => value === '' ? undefined : value,
  z.string().trim().regex(/^[+0-9()\-\s]{6,30}$/).optional()
);
const createStudentSchema = z.object({
  enrollmentNo: z.string().trim().toUpperCase().min(1).max(120),
  name: z.string().trim().min(2).max(120),
  branch: z.string().trim().toUpperCase().min(1).max(120),
  semester: z.string().trim().toUpperCase().min(1).max(40),
  section: z.string().trim().toUpperCase().min(1).max(40),
  academicYear: z.string().trim().min(4).max(20),
  email: optionalEmail,
  mobileNumber: optionalMobile,
});
const statusSchema = z.object({ isActive: z.boolean() });
const portalAccessSchema = z.object({ enabled: z.boolean() });

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function studentOutput(
  student: {
    _id: Types.ObjectId;
    enrollmentNo: string;
    name: string;
    branch: string;
    semester: string;
    section: string;
    academicYear: string;
    email?: string;
    mobileNumber?: string;
    isActive: boolean;
    portalAccessEnabled: boolean;
    createdAt?: Date;
    studentDeviceTokenHash?: string | null;
    studentDeviceRevokedAt?: Date | null;
    studentSessionTokenHash?: string | null;
    studentSessionExpiresAt?: Date;
  },
  now: Date
) {
  const hasSession = Boolean(student.studentSessionTokenHash);
  const isSessionActive = Boolean(
    hasSession &&
    student.studentSessionExpiresAt &&
    student.studentSessionExpiresAt > now
  );
  return {
    id: String(student._id),
    enrollmentNo: student.enrollmentNo,
    name: student.name,
    branch: student.branch,
    semester: student.semester,
    section: student.section,
    academicYear: student.academicYear,
    email: student.email,
    mobileNumber: student.mobileNumber,
    isActive: student.isActive,
    portalAccessEnabled: student.portalAccessEnabled,
    createdAt: student.createdAt,
    deviceStatus: student.studentDeviceTokenHash
      ? 'Permanently Registered'
      : student.studentDeviceRevokedAt
        ? 'Reset Required'
        : 'Not Registered',
    sessionStatus: isSessionActive ? 'Active' : hasSession ? 'Expired' : 'Inactive',
  };
}

export async function listStudentsHandler(req: Request, res: Response) {
  const query = z.object({
    enrollmentNo: z.string().trim().max(120).optional(),
    name: z.string().trim().max(120).optional(),
    branch: z.string().trim().max(120).optional(),
    semester: z.string().trim().max(40).optional(),
    section: z.string().trim().max(40).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(10),
  }).safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ success: false, message: 'Provide valid student filters.' });
    return;
  }

  const filter: Record<string, unknown> = {};
  if (query.data.enrollmentNo) {
    filter.enrollmentNo = { $regex: escapeRegex(query.data.enrollmentNo.toUpperCase()) };
  }
  if (query.data.name) {
    filter.name = { $regex: escapeRegex(query.data.name), $options: 'i' };
  }
  if (query.data.branch) {
    filter.branch = { $regex: `^${escapeRegex(query.data.branch)}$`, $options: 'i' };
  }
  if (query.data.semester) {
    filter.semester = { $regex: `^${escapeRegex(query.data.semester)}$`, $options: 'i' };
  }
  if (query.data.section) {
    filter.section = { $regex: `^${escapeRegex(query.data.section)}$`, $options: 'i' };
  }

  const [students, total] = await Promise.all([
    Student.find(filter)
    .select('+studentSessionTokenHash +studentDeviceTokenHash')
      .sort({ createdAt: -1, _id: -1 })
      .skip((query.data.page - 1) * query.data.pageSize)
      .limit(query.data.pageSize)
      .lean(),
    Student.countDocuments(filter),
  ]);
  const now = new Date();
  res.json({
    success: true,
    students: students.map((student) => studentOutput(student, now)),
    pagination: {
      page: query.data.page,
      pageSize: query.data.pageSize,
      total,
      totalPages: Math.ceil(total / query.data.pageSize),
    },
  });
}

export async function createStudentHandler(req: Request, res: Response) {
  const input = createStudentSchema.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({
      success: false,
      message: 'Provide valid student details, including the academic year.',
      errors: input.error.flatten().fieldErrors,
    });
    return;
  }

  const enrollmentNo = input.data.enrollmentNo.trim().toUpperCase();
  if (await Student.exists({ enrollmentNo })) {
    res.status(409).json({ success: false, message: 'This enrollment number is already registered.' });
    return;
  }

  try {
    const student = await Student.create({
      ...input.data,
      enrollmentNo,
      rollNumber: enrollmentNo,
      isActive: true,
      portalAccessEnabled: true,
      studentDeviceRebindAllowed: true,
    });
    res.status(201).json({
      success: true,
      student: {
        id: String(student._id),
        enrollmentNo: student.enrollmentNo,
        name: student.name,
        branch: student.branch,
        semester: student.semester,
        section: student.section,
        academicYear: student.academicYear,
        email: student.email,
        mobileNumber: student.mobileNumber,
        isActive: student.isActive,
        portalAccessEnabled: student.portalAccessEnabled,
        createdAt: student.createdAt,
        deviceStatus: 'Not Registered',
      },
    });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
      res.status(409).json({ success: false, message: 'This enrollment number is already registered.' });
      return;
    }
    throw error;
  }
}

export async function getStudentHandler(req: Request, res: Response) {
  const studentId = parseRouteParam(
    req,
    res,
    'studentId',
    objectIdParamSchema,
    'Invalid student ID.'
  );
  if (!studentId) return;
  const student = await Student.findById(studentId)
    .select('+studentSessionTokenHash +studentDeviceTokenHash')
    .lean();
  if (!student) {
    res.status(404).json({ success: false, message: 'Student registration not found.' });
    return;
  }
  res.json({ success: true, student: studentOutput(student, new Date()) });
}

export async function updateStudentStatusHandler(req: Request, res: Response) {
  const studentId = parseRouteParam(
    req,
    res,
    'studentId',
    objectIdParamSchema,
    'Invalid student ID.'
  );
  if (!studentId) return;
  const input = statusSchema.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ success: false, message: 'Provide a valid student account status.' });
    return;
  }
  const update: Record<string, unknown> = {
    isActive: input.data.isActive,
    portalAccessEnabled: input.data.isActive,
  };
  if (!input.data.isActive) {
    update.studentSessionTokenHash = null;
    update.studentSessionRevokedAt = new Date();
    update.studentSessionExpiresAt = null;
  }
  let student: HydratedDocument<StudentFields> | null;
  try {
    student = await Student.findByIdAndUpdate(
      studentId,
      { $set: update },
      { new: true, runValidators: true }
    );
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
      res.status(409).json({
        success: false,
        message: 'Another active registration already uses this enrollment number.',
      });
      return;
    }
    throw error;
  }
  if (!student) {
    res.status(404).json({ success: false, message: 'Student registration not found.' });
    return;
  }
  res.json({
    success: true,
    student: {
      id: String(student._id),
      enrollmentNo: student.enrollmentNo,
      name: student.name,
      isActive: student.isActive,
      portalAccessEnabled: student.portalAccessEnabled,
    },
  });
}

export async function revokeStudentSessionHandler(req: Request, res: Response) {
  const studentId = parseRouteParam(
    req,
    res,
    'studentId',
    objectIdParamSchema,
    'Invalid student ID.'
  );
  if (!studentId) return;
  const student = await Student.findByIdAndUpdate(
    studentId,
    {
      $set: {
        studentSessionTokenHash: null,
        studentSessionRevokedAt: new Date(),
      },
      $unset: {
        studentSessionExpiresAt: 1,
        studentSessionUserAgent: 1,
      },
    },
    { new: true }
  ).select('_id');
  if (!student) {
    res.status(404).json({ success: false, message: 'Student registration not found.' });
    return;
  }
  res.json({ success: true, message: 'Student device session revoked.' });
}

export async function resetStudentDeviceHandler(req: Request, res: Response) {
  const studentId = parseRouteParam(
    req,
    res,
    'studentId',
    objectIdParamSchema,
    'Invalid student ID.'
  );
  if (!studentId) return;
  const student = await Student.findByIdAndUpdate(
    studentId,
    {
      $set: {
        studentDeviceTokenHash: null,
        studentDeviceRevokedAt: new Date(),
        studentDeviceRebindAllowed: true,
        studentSessionTokenHash: null,
        studentSessionRevokedAt: new Date(),
      },
      $unset: {
        studentSessionExpiresAt: 1,
        studentSessionUserAgent: 1,
      },
    },
    { new: true }
  ).select('_id studentDeviceTokenHash studentDeviceRevokedAt');
  if (!student) {
    res.status(404).json({ success: false, message: 'Student registration not found.' });
    return;
  }
  res.json({
    success: true,
    deviceStatus: 'Reset Required',
    message: 'Permanent device registration was reset. The student must register again on the intended device.',
  });
}

export async function updateStudentPortalAccessHandler(req: Request, res: Response) {
  const studentId = parseRouteParam(
    req,
    res,
    'studentId',
    objectIdParamSchema,
    'Invalid student ID.'
  );
  if (!studentId) return;
  const input = portalAccessSchema.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ success: false, message: 'Provide a valid student portal access status.' });
    return;
  }
  const update: Record<string, unknown> = {
    portalAccessEnabled: input.data.enabled,
  };
  if (!input.data.enabled) {
    update.studentSessionTokenHash = null;
    update.studentSessionRevokedAt = new Date();
    update.studentSessionExpiresAt = null;
  }
  const student = await Student.findByIdAndUpdate(
    studentId,
    { $set: update },
    { new: true, runValidators: true }
  ).select('_id portalAccessEnabled');
  if (!student) {
    res.status(404).json({ success: false, message: 'Student registration not found.' });
    return;
  }
  res.json({
    success: true,
    portalAccessEnabled: student.portalAccessEnabled,
  });
}

export async function deleteStudentRegistrationHandler(req: Request, res: Response) {
  const studentId = parseRouteParam(
    req,
    res,
    'studentId',
    objectIdParamSchema,
    'Invalid student ID.'
  );
  if (!studentId) return;
  const student = await Student.findByIdAndUpdate(
    studentId,
    {
      $set: {
        isActive: false,
        portalAccessEnabled: false,
        studentDeviceTokenHash: null,
        studentDeviceRevokedAt: new Date(),
        studentDeviceRebindAllowed: true,
        studentSessionTokenHash: null,
        studentSessionRevokedAt: new Date(),
      },
      $unset: {
        studentSessionExpiresAt: 1,
        studentSessionUserAgent: 1,
      },
    },
    { new: true }
  ).select('_id');
  if (!student) {
    res.status(404).json({ success: false, message: 'Student registration not found.' });
    return;
  }
  res.json({ success: true, message: 'Student registration deactivated.' });
}
