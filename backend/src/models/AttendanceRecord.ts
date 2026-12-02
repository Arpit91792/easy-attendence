import { Model, model, models, Schema, Types } from 'mongoose';

export type AttendanceStatus = 'PRESENT' | 'ABSENT';

export interface AttendanceRecordFields {
  sessionId: string;
  studentId: Types.ObjectId;
  deviceId?: string;
  rollNumber: string;
  enrollmentNo: string;
  studentName: string;
  status: AttendanceStatus;
  bluetoothVerified: boolean;
  rssi?: number;
  markedAt?: Date;
}

const attendanceRecordSchema = new Schema<AttendanceRecordFields>(
  {
    sessionId: { type: String, required: true, immutable: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true, immutable: true },
    deviceId: { type: String, trim: true, maxlength: 128 },
    rollNumber: { type: String, required: true },
    enrollmentNo: { type: String, required: true },
    studentName: { type: String, required: true },
    status: { type: String, enum: ['PRESENT', 'ABSENT'], required: true },
    bluetoothVerified: { type: Boolean, required: true, default: false },
    rssi: { type: Number, min: -127, max: 20 },
    markedAt: { type: Date },
  },
  { timestamps: true }
);

attendanceRecordSchema.index({ sessionId: 1, studentId: 1 }, { unique: true });
attendanceRecordSchema.index(
  { sessionId: 1, deviceId: 1 },
  { unique: true, partialFilterExpression: { deviceId: { $type: 'string' } } }
);
attendanceRecordSchema.index({ enrollmentNo: 1, createdAt: -1 });

export const AttendanceRecord =
  (models.AttendanceRecord as Model<AttendanceRecordFields> | undefined) ||
  model<AttendanceRecordFields>('AttendanceRecord', attendanceRecordSchema);
