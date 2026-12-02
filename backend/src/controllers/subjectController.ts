import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { AuthenticatedRequest } from '../middleware/auth';
import { AcademicClass } from '../models/AcademicClass';
import { Subject } from '../models/Subject';

const subjectSchema = z.object({
  code: z.string().trim().min(1).max(30),
  name: z.string().trim().min(2).max(160),
  type: z.enum(['THEORY', 'PRACTICAL']),
  branch: z.string().trim().min(1).max(120),
  semester: z.string().trim().min(1).max(40),
  academicYear: z.string().trim().min(4).max(20),
  weeklyLectures: z.number().int().min(1).max(40),
});

export async function listSubjectsHandler(req: AuthenticatedRequest, res: Response) {
  if (!req.auth) {
    res.status(401).json({ success: false, message: 'Authentication required.' });
    return;
  }
  const filter =
    req.auth.role === 'SUPER_ADMIN'
      ? { isActive: true }
      : {
          _id: {
            $in: await AcademicClass.distinct('subjectIds', {
              teacherIds: new Types.ObjectId(req.auth.userId),
              isActive: true,
            }),
          },
          isActive: true,
        };
  const subjects = await Subject.find(filter)
    .sort({ branch: 1, semester: 1, name: 1 })
    .lean();
  res.json({
    success: true,
    subjects: subjects.map((subject) => ({
      id: String(subject._id),
      code: subject.code,
      name: subject.name,
      type: subject.type,
      branch: subject.branch,
      semester: subject.semester,
      academicYear: subject.academicYear,
      weeklyLectures: subject.weeklyLectures,
    })),
  });
}

export async function createSubjectHandler(req: Request, res: Response) {
  const input = subjectSchema.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ success: false, message: 'Provide valid subject details.' });
    return;
  }
  const auth = (req as AuthenticatedRequest).auth;
  if (!auth || !Types.ObjectId.isValid(auth.userId)) {
    res.status(401).json({ success: false, message: 'A database-backed administrator session is required.' });
    return;
  }
  try {
    const subject = await Subject.create({ ...input.data, createdBy: auth.userId });
    res.status(201).json({
      success: true,
      subject: {
        id: String(subject._id),
        code: subject.code,
        name: subject.name,
        type: subject.type,
        branch: subject.branch,
        semester: subject.semester,
        academicYear: subject.academicYear,
        weeklyLectures: subject.weeklyLectures,
      },
    });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
      res.status(409).json({ success: false, message: 'This subject code already exists for the selected class details.' });
      return;
    }
    throw error;
  }
}
