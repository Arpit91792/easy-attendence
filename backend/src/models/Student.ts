import { Model, model, models, Schema } from 'mongoose';

export interface StudentFields {
  rollNumber: string;
  enrollmentNo: string;
  name: string;
  email?: string;
  mobileNumber?: string;
  branch: string;
  semester: string;
  section: string;
  academicYear: string;
  isActive: boolean;
  portalAccessEnabled: boolean;
  studentDeviceTokenHash?: string | null;
  studentDeviceBoundAt?: Date;
  studentDeviceRevokedAt?: Date | null;
  studentDeviceRebindAllowed: boolean;
  studentSessionTokenHash?: string | null;
  studentSessionCreatedAt?: Date;
  studentSessionLastActiveAt?: Date;
  studentSessionExpiresAt?: Date;
  studentSessionRevokedAt?: Date | null;
  studentSessionUserAgent?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

const studentSchema = new Schema<StudentFields>(
  {
    rollNumber: { type: String, required: true, trim: true, uppercase: true, maxlength: 120 },
    enrollmentNo: { type: String, required: true, trim: true, uppercase: true, maxlength: 120 },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, trim: true, lowercase: true, maxlength: 254 },
    mobileNumber: { type: String, trim: true, maxlength: 30 },
    branch: { type: String, required: true, trim: true, maxlength: 120 },
    semester: { type: String, required: true, trim: true, maxlength: 40 },
    section: { type: String, required: true, trim: true, maxlength: 40 },
    academicYear: { type: String, required: true, trim: true, maxlength: 20 },
    isActive: { type: Boolean, default: true, required: true },
    portalAccessEnabled: { type: Boolean, default: false, required: true },
    studentDeviceTokenHash: { type: String, select: false, default: null },
    studentDeviceBoundAt: { type: Date },
    studentDeviceRevokedAt: { type: Date, default: null },
    studentDeviceRebindAllowed: { type: Boolean, default: true, required: true },
    studentSessionTokenHash: { type: String, select: false, default: null },
    studentSessionCreatedAt: { type: Date },
    studentSessionLastActiveAt: { type: Date },
    studentSessionExpiresAt: { type: Date },
    studentSessionRevokedAt: { type: Date, default: null },
    studentSessionUserAgent: { type: String, maxlength: 512 },
  },
  { timestamps: true }
);

studentSchema.index(
  { enrollmentNo: 1 },
  { unique: true, partialFilterExpression: { isActive: true } }
);
studentSchema.index(
  { studentDeviceTokenHash: 1 },
  {
    unique: true,
    partialFilterExpression: { studentDeviceTokenHash: { $type: 'string' } },
  }
);
studentSchema.index(
  { studentSessionTokenHash: 1 },
  {
    unique: true,
    partialFilterExpression: { studentSessionTokenHash: { $type: 'string' } },
  }
);

export const Student =
  (models.Student as Model<StudentFields> | undefined) ||
  model<StudentFields>('Student', studentSchema);
