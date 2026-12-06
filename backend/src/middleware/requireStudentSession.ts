import { NextFunction, Request, Response } from 'express';
import {
  clearStudentSessionCookie,
  getStudentForSession,
  setStudentSessionCookie,
  STUDENT_SESSION_COOKIE,
} from '../services/studentPortalService';

export interface AuthenticatedStudent {
  studentId: string;
  enrollmentNo: string;
}

declare global {
  namespace Express {
    interface Request {
      studentAuth?: AuthenticatedStudent;
    }
  }
}

export async function requireStudentSession(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const token = req.cookies?.[STUDENT_SESSION_COOKIE];
  if (!token) {
    res.status(401).json({ success: false, message: 'Student authentication required.' });
    return;
  }

  const student = await getStudentForSession(token);
  if (!student) {
    clearStudentSessionCookie(res);
    res.status(401).json({ success: false, message: 'Student session is invalid or expired.' });
    return;
  }

  req.studentAuth = {
    studentId: String(student._id),
    enrollmentNo: student.enrollmentNo,
  };
  setStudentSessionCookie(res, token);
  next();
}
