import { Model, model, models, Schema, Types } from 'mongoose';

export type AttendanceSessionStatus = 'ACTIVE' | 'ENDED' | 'EXPIRED';
export type BroadcasterStatus = 'PENDING' | 'BROADCASTING' | 'STOPPED' | 'UNAVAILABLE';

export interface AttendanceSessionFields {
  sessionId: string;
  publicToken: string;
  publicTokenHash: string;
  attendanceCode?: string;
  blePayload: string;
  classId: Types.ObjectId;
  subjectId?: Types.ObjectId;
  subjectName?: string;
  teacherId: Types.ObjectId;
  enrolledStudentIds: Types.ObjectId[];
  academicYear: string;
  lectureNumber: number;
  startedAt: Date;
  expiresAt: Date;
  endedAt?: Date;
  status: AttendanceSessionStatus;
  broadcasterStatus: BroadcasterStatus;
  attendanceRevision: number;
  presentCount: number;
  savedAt?: Date;
}

const attendanceSessionSchema = new Schema<AttendanceSessionFields>(
  {
    sessionId: { type: String, required: true, unique: true, immutable: true },
    publicToken: { type: String, required: true, select: false },
    publicTokenHash: { type: String, required: true, select: false },
    attendanceCode: { type: String, match: /^\d{4}$/, select: false },
    blePayload: { type: String, required: true, select: false },
    classId: { type: Schema.Types.ObjectId, ref: 'AcademicClass', required: true },
    subjectId: { type: Schema.Types.ObjectId, ref: 'Subject' },
    subjectName: { type: String, trim: true, maxlength: 160 },
    teacherId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    enrolledStudentIds: [{ type: Schema.Types.ObjectId, ref: 'Student' }],
    academicYear: { type: String, required: true },
    lectureNumber: { type: Number, required: true, min: 1, max: 30 },
    startedAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    endedAt: { type: Date },
    status: { type: String, enum: ['ACTIVE', 'ENDED', 'EXPIRED'], required: true, default: 'ACTIVE' },
    broadcasterStatus: {
      type: String,
      enum: ['PENDING', 'BROADCASTING', 'STOPPED', 'UNAVAILABLE'],
      required: true,
      default: 'PENDING',
    },
    attendanceRevision: { type: Number, required: true, default: 0 },
    presentCount: { type: Number, required: true, default: 0, min: 0 },
    savedAt: { type: Date },
  },
  { timestamps: true }
);

attendanceSessionSchema.index({ classId: 1, startedAt: -1 });
attendanceSessionSchema.index({ enrolledStudentIds: 1, status: 1, startedAt: -1 });
attendanceSessionSchema.index({ classId: 1, status: 1, startedAt: -1 });
attendanceSessionSchema.index({ teacherId: 1, startedAt: -1 });
attendanceSessionSchema.index({ status: 1, expiresAt: 1 });
attendanceSessionSchema.index(
  { attendanceCode: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'ACTIVE', attendanceCode: { $type: 'string' } },
  }
);

export const AttendanceSession =
  (models.AttendanceSession as Model<AttendanceSessionFields> | undefined) ||
  model<AttendanceSessionFields>('AttendanceSession', attendanceSessionSchema);
