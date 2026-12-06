import { Model, model, models, Schema, Types } from 'mongoose';

export type AttendanceStatus = 'PRESENT' | 'ABSENT';

export interface LocationVerification {
  enabled: boolean;
  verified: boolean;
  distanceInMeters?: number;
  accuracyInMeters?: number;
  verifiedAt?: Date;
  failureReason?: string;
}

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
  locationVerification?: LocationVerification;
  createdAt?: Date;
  updatedAt?: Date;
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
    locationVerification: {
      enabled: { type: Boolean, required: true, default: false },
      verified: { type: Boolean, required: true, default: false },
      distanceInMeters: { type: Number, min: 0 },
      accuracyInMeters: { type: Number, min: 0 },
      verifiedAt: { type: Date },
      failureReason: { type: String, trim: true, maxlength: 500 },
    },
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
