import { Request, Response } from 'express';
import { z } from 'zod';
import { AuthenticatedRequest } from '../middleware/auth';
import { Student } from '../models/Student';
import {
  clearStudentSessionCookie,
  getStudentDashboard,
  normalizeEnrollmentNumber,
  registerStudent,
  registerStudentSession,
  setStudentDeviceCookie,
  revokeStudentSession,
  setStudentSessionCookie,
  STUDENT_DEVICE_COOKIE,
  STUDENT_SESSION_COOKIE,
} from '../services/studentPortalService';

const loginSchema = z.object({
  enrollmentNo: z.string().trim().min(1).max(120),
});
const optionalEmail = z.preprocess(
  (value) => value === '' ? undefined : value,
  z.string().trim().email().max(254).optional()
);
const optionalMobile = z.preprocess(
  (value) => value === '' ? undefined : value,
  z.string().trim().regex(/^[+0-9()\-\s]{6,30}$/).optional()
);
const registrationSchema = z.object({
  enrollmentNo: z.string().trim().min(1).max(120),
  name: z.string().trim().min(2).max(120),
  email: optionalEmail,
  mobileNumber: optionalMobile,
  branch: z.string().trim().min(1).max(120),
  semester: z.string().trim().min(1).max(40),
  section: z.string().trim().min(1).max(40),
});
const dashboardQuerySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`))).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`))).optional(),
  classId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  semester: z.string().trim().max(40).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
}).superRefine((query, context) => {
  if (query.from && query.to && query.from > query.to) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['to'],
      message: 'End date must be on or after the start date.',
    });
  }
});

function dashboardDate(value: string | undefined, endOfDay = false) {
  if (!value) return undefined;
  return new Date(`${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`);
}

export async function studentRegistrationHandler(req: Request, res: Response) {
  const input = registrationSchema.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({
      success: false,
      message: 'Provide valid student registration details.',
      errors: input.error.flatten().fieldErrors,
    });
    return;
  }
  const result = await registerStudent(
    {
      ...input.data,
      enrollmentNo: normalizeEnrollmentNumber(input.data.enrollmentNo),
    },
    req.cookies?.[STUDENT_DEVICE_COOKIE],
    req.get('user-agent')
  );
  if (result.kind === 'device-bound') {
    res.status(409).json({
      success: false,
      code: 'STUDENT_DEVICE_BOUND',
      message: 'This student account is permanently registered on another device. Please contact your administrator to reset your device registration.',
    });
    return;
  }
  if (result.kind === 'reset-required') {
    res.status(409).json({
      success: false,
      code: 'STUDENT_DEVICE_RESET_REQUIRED',
      message: 'This student account needs an administrator to reset its device registration before it can be registered again.',
    });
    return;
  }
  if (result.kind === 'details-mismatch') {
    res.status(409).json({
      success: false,
      code: 'STUDENT_DETAILS_MISMATCH',
      message: 'A registration already exists with different student details. Please contact your administrator.',
    });
    return;
  }
  if (result.kind === 'no-active-class') {
    res.status(422).json({
      success: false,
      code: 'NO_ACTIVE_CLASS_PLACEMENT',
      message: 'No active class matches this branch, semester and section. Contact your institution before registering.',
    });
    return;
  }
  if (result.kind === 'duplicate') {
    res.status(409).json({
      success: false,
      code: 'STUDENT_ALREADY_REGISTERED',
      message: 'This enrollment number is already registered. Use student login or contact your administrator.',
    });
    return;
  }

  setStudentDeviceCookie(res, result.deviceToken);
  setStudentSessionCookie(res, result.sessionToken);
  res.status(201).json({ success: true, student: result.student });
}

export async function studentLoginHandler(req: Request, res: Response) {
  const input = loginSchema.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ success: false, message: 'Enter a valid enrollment number.' });
    return;
  }

  const result = await registerStudentSession(
    normalizeEnrollmentNumber(input.data.enrollmentNo),
    req.cookies?.[STUDENT_DEVICE_COOKIE],
    req.get('user-agent')
  );
  if (result.kind === 'device-bound') {
    res.status(409).json({
      success: false,
      code: 'STUDENT_DEVICE_BOUND',
      message: 'This student account is permanently registered on another device. Please contact your administrator to reset your device registration.',
    });
    return;
  }
  if (result.kind === 'device-registration-required') {
    res.status(409).json({
      success: false,
      code: 'STUDENT_DEVICE_REGISTRATION_REQUIRED',
      message: 'This browser has no registered device credential. Register on the device you intend to use, or contact your administrator.',
    });
    return;
  }
  if (result.kind === 'unavailable') {
    res.status(401).json({
      success: false,
      message: 'Enrollment number is not registered or the student account is disabled.',
    });
    return;
  }

  setStudentSessionCookie(res, result.sessionToken);
  res.json({ success: true, student: result.student });
}

export async function studentLogoutHandler(req: Request, res: Response) {
  await revokeStudentSession(
    req.cookies?.[STUDENT_SESSION_COOKIE],
    req.cookies?.[STUDENT_DEVICE_COOKIE]
  );
  clearStudentSessionCookie(res);
  res.status(204).end();
}

export async function studentMeHandler(req: AuthenticatedRequest, res: Response) {
  if (!req.studentAuth) {
    res.status(401).json({ success: false, message: 'Student authentication required.' });
    return;
  }
  const student = await Student.findOne({
    _id: req.studentAuth.studentId,
    isActive: true,
    portalAccessEnabled: true,
  })
    .select('name enrollmentNo branch semester section academicYear')
    .lean();
  if (!student) {
    res.status(401).json({ success: false, message: 'Student account is unavailable.' });
    return;
  }
  res.json({
    success: true,
    student: {
      name: student.name,
      enrollmentNo: student.enrollmentNo,
      branch: student.branch,
      semester: student.semester,
      section: student.section,
      academicYear: student.academicYear,
      deviceStatus: 'Permanently Registered',
    },
  });
}

export async function studentDashboardHandler(req: AuthenticatedRequest, res: Response) {
  if (!req.studentAuth) {
    res.status(401).json({ success: false, message: 'Student authentication required.' });
    return;
  }
  const query = dashboardQuerySchema.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({
      success: false,
      message: 'Provide valid attendance filters.',
      errors: query.error.flatten().fieldErrors,
    });
    return;
  }
  const dashboard = await getStudentDashboard(req.studentAuth.studentId, {
    from: dashboardDate(query.data.from),
    to: dashboardDate(query.data.to, true),
    classId: query.data.classId,
    semester: query.data.semester,
    page: query.data.page,
    pageSize: query.data.pageSize,
  });
  if (!dashboard) {
    res.status(401).json({ success: false, message: 'Student account is unavailable.' });
    return;
  }
  res.json({ success: true, ...dashboard });
}