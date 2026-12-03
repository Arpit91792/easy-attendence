import { Model, model, models, Schema } from 'mongoose';

export interface AttendanceQrCodeUseFields {
  sessionId: string;
  timestamp: number;
  expiresAt: Date;
}

const attendanceQrCodeUseSchema = new Schema<AttendanceQrCodeUseFields>(
  {
    sessionId: { type: String, required: true },
    timestamp: { type: Number, required: true },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false }
);

attendanceQrCodeUseSchema.index(
  { sessionId: 1, timestamp: 1 },
  { unique: true }
);
attendanceQrCodeUseSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const AttendanceQrCodeUse =
  (models.AttendanceQrCodeUse as Model<AttendanceQrCodeUseFields> | undefined) ||
  model<AttendanceQrCodeUseFields>('AttendanceQrCodeUse', attendanceQrCodeUseSchema);
