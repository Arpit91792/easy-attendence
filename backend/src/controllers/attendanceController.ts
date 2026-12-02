import { Request, Response } from 'express';
import { z } from 'zod';
import { objectIdParamSchema, parseRouteParam } from '../middleware/routeParams';
import {
  getClassAttendanceForDay,
  getDailyAttendance,
} from '../services/attendanceService';

function localDateValue() {
  const date = new Date();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value &&
    value <= localDateValue()
  );
});

export async function listDailyAttendanceHandler(req: Request, res: Response) {
  const query = z.object({
    startDate: dateSchema,
    endDate: dateSchema,
    classId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  }).safeParse(req.query);
  if (!query.success) {
    res.status(400).json({
      success: false,
      message: 'Provide a valid date range and optional class ID.',
    });
    return;
  }
  const dayCount =
    (Date.parse(`${query.data.endDate}T00:00:00.000Z`) -
      Date.parse(`${query.data.startDate}T00:00:00.000Z`)) /
      86_400_000 +
    1;
  if (query.data.startDate > query.data.endDate || dayCount > 366) {
    res.status(400).json({
      success: false,
      message: 'The date range must be ordered and cannot exceed 366 days.',
    });
    return;
  }
  res.json({
    success: true,
    ...(await getDailyAttendance(query.data)),
  });
}

export async function getClassAttendanceHandler(req: Request, res: Response) {
  const classId = parseRouteParam(
    req,
    res,
    'classId',
    objectIdParamSchema,
    'Provide a valid class ID and date.'
  );
  if (!classId) return;
  const query = z.object({ date: dateSchema }).safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ success: false, message: 'Provide a valid class ID and date.' });
    return;
  }
  res.json({
    success: true,
    record: await getClassAttendanceForDay(classId, query.data.date),
  });
}
