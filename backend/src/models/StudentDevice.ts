import { Model, model, models, Schema, Types } from 'mongoose';

export interface StudentDeviceFields {
  deviceId: string;
  studentId: Types.ObjectId;
  publicKey: string;
  isActive: boolean;
  registeredBy?: Types.ObjectId;
  createdAt?: Date;
  updatedAt?: Date;
  lastLoginAt?: Date;
  revokedAt?: Date;
  revokedBy?: Types.ObjectId;
  replacedAt?: Date;
}

const studentDeviceSchema = new Schema<StudentDeviceFields>(
  {
    deviceId: { type: String, required: true, trim: true, maxlength: 128 },
    studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true },
    publicKey: { type: String, required: true, maxlength: 1024 },
    isActive: { type: Boolean, required: true, default: true },
    registeredBy: { type: Schema.Types.ObjectId, ref: 'User' },
    lastLoginAt: { type: Date },
    revokedAt: { type: Date },
    revokedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    replacedAt: { type: Date },
  },
  { timestamps: true }
);

studentDeviceSchema.index(
  { deviceId: 1 },
  { unique: true, partialFilterExpression: { isActive: true } }
);
studentDeviceSchema.index(
  { studentId: 1 },
  { unique: true, partialFilterExpression: { isActive: true } }
);

export const StudentDevice =
  (models.StudentDevice as Model<StudentDeviceFields> | undefined) ||
  model<StudentDeviceFields>('StudentDevice', studentDeviceSchema);
