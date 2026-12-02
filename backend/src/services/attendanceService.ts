import { Types } from 'mongoose';
import { AcademicClass } from '../models/AcademicClass';
import { AttendanceRecord } from '../models/AttendanceRecord';
import { AttendanceSession } from '../models/AttendanceSession';

function dayBounds(date: string) {
  const start = new Date(`${date}T00:00:00.000Z`);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);
  return { start, end };
}

export async function getDailyAttendance(filters: {
  startDate: string;
  endDate: string;
  classId?: string;
}) {
  const start = new Date(`${filters.startDate}T00:00:00.000Z`);
  const end = new Date(`${filters.endDate}T00:00:00.000Z`);
  end.setUTCDate(end.getUTCDate() + 1);
  const sessionFilter: Record<string, unknown> = {
    status: { $in: ['ENDED', 'EXPIRED'] },
    startedAt: { $gte: start, $lt: end },
  };
  if (filters.classId) sessionFilter.classId = new Types.ObjectId(filters.classId);

  const sessions = await AttendanceSession.find(sessionFilter)
    .select('sessionId startedAt')
    .lean();
  const totalsByDate = new Map<string, { presentCount: number; totalCount: number }>();
  const dateBySessionId = new Map(
    sessions.map((session) => [session.sessionId, session.startedAt.toISOString().slice(0, 10)])
  );
  const dates: string[] = [];
  const dayCount = Math.round((end.getTime() - start.getTime()) / 86_400_000);
  for (let index = 0; index < dayCount; index += 1) {
    const date = new Date(start);
    date.setUTCDate(start.getUTCDate() + index);
    const dateValue = date.toISOString().slice(0, 10);
    dates.push(dateValue);
    totalsByDate.set(dateValue, { presentCount: 0, totalCount: 0 });
  }

  if (sessions.length > 0) {
    const groupedRecords = await AttendanceRecord.aggregate<{
      _id: { sessionId: string; status: 'PRESENT' | 'ABSENT' };
      count: number;
    }>([
      { $match: { sessionId: { $in: sessions.map((session) => session.sessionId) } } },
      { $group: { _id: { sessionId: '$sessionId', status: '$status' }, count: { $sum: 1 } } },
    ]);
    for (const group of groupedRecords) {
      const date = dateBySessionId.get(group._id.sessionId);
      if (!date) continue;
      const totals = totalsByDate.get(date);
      if (!totals) continue;
      totals.totalCount += group.count;
      if (group._id.status === 'PRESENT') totals.presentCount += group.count;
    }
  }

  const data = dates.map((date) => {
    const totals = totalsByDate.get(date) || { presentCount: 0, totalCount: 0 };
    const absentCount = totals.totalCount - totals.presentCount;
    return {
      date,
      presentCount: totals.presentCount,
      absentCount,
      totalCount: totals.totalCount,
      presentPercentage:
        totals.totalCount === 0 ? null : Math.round((totals.presentCount / totals.totalCount) * 1000) / 10,
      absentPercentage:
        totals.totalCount === 0 ? null : Math.round((absentCount / totals.totalCount) * 1000) / 10,
    };
  });
  const summary = data.reduce(
    (result, point) => ({
      presentCount: result.presentCount + point.presentCount,
      absentCount: result.absentCount + point.absentCount,
      totalCount: result.totalCount + point.totalCount,
    }),
    { presentCount: 0, absentCount: 0, totalCount: 0 }
  );
  return {
    data,
    summary: {
      ...summary,
      presentPercentage:
        summary.totalCount === 0 ? null : Math.round((summary.presentCount / summary.totalCount) * 1000) / 10,
      absentPercentage:
        summary.totalCount === 0 ? null : Math.round((summary.absentCount / summary.totalCount) * 1000) / 10,
    },
  };
}

export async function getClassAttendanceForDay(classId: string, date: string) {
  if (!Types.ObjectId.isValid(classId)) return null;
  const { start, end } = dayBounds(date);
  const session = await AttendanceSession.findOne({
    classId: new Types.ObjectId(classId),
    status: { $in: ['ENDED', 'EXPIRED'] },
    startedAt: { $gte: start, $lt: end },
  }).sort({ startedAt: -1 }).lean();
  if (!session) return null;
  const [classRecord, records] = await Promise.all([
    AcademicClass.findById(classId).select('branch section').lean(),
    AttendanceRecord.find({ sessionId: session.sessionId }).sort({ rollNumber: 1 }).lean(),
  ]);
  return {
    id: session.sessionId,
    date,
    classId,
    branch: classRecord?.branch || '',
    section: classRecord?.section || '',
    markedBy: String(session.teacherId),
    submittedAt: session.endedAt?.toISOString() || session.startedAt.toISOString(),
    students: records.map((record) => ({
      id: String(record.studentId),
      name: record.studentName,
      enrollmentNo: record.enrollmentNo,
      present: record.status === 'PRESENT',
    })),
  };
}
