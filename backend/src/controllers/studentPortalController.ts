import { Request, Response } from 'express';
import { z } from 'zod';
import { AuthenticatedRequest } from '../middleware/auth';
import { Student } from '../models/Student';
import {
  clearStudentSessionCookie,
  getStudentDashboard,
  normalizeEnrollmentNumber,
  registerStudentSession,
  revokeStudentSession,
  setStudentSessionCookie,
  STUDENT_SESSION_COOKIE,
} from '../services/studentPortalService';

const loginSchema = z.object({
  enrollmentNo: z.string().trim().min(1).max(120),
});

export async function studentLoginHandler(req: Request, res: Response) {
  const input = loginSchema.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ success: false, message: 'Enter a valid enrollment number.' });
    return;
  }

  const result = await registerStudentSession(
    normalizeEnrollmentNumber(input.data.enrollmentNo),
    req.get('user-agent')
  );
  if (result.kind === 'already-active') {
    res.status(409).json({
      success: false,
      code: 'STUDENT_SESSION_ACTIVE',
      message: 'You are already logged in on another device. Please logout from your previous device before logging in here.',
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

  setStudentSessionCookie(res, result.token);
  res.json({
    success: true,
    student: {
      name: result.student.name,
      enrollmentNo: result.student.enrollmentNo,
      branch: result.student.branch,
      semester: result.student.semester,
      section: result.student.section,
    },
  });
}

export async function studentLogoutHandler(req: Request, res: Response) {
  await revokeStudentSession(req.cookies?.[STUDENT_SESSION_COOKIE]);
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
      deviceStatus: 'Active on One Device',
    },
  });
}

export async function studentDashboardHandler(req: AuthenticatedRequest, res: Response) {
  if (!req.studentAuth) {
    res.status(401).json({ success: false, message: 'Student authentication required.' });
    return;
  }
  const dashboard = await getStudentDashboard(req.studentAuth.studentId);
  if (!dashboard) {
    res.status(401).json({ success: false, message: 'Student account is unavailable.' });
    return;
  }
  res.json({ success: true, ...dashboard });
}