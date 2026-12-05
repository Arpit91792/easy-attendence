import { Model, model, models, Schema, Types } from 'mongoose';

export interface ClassGeofencing {
  enabled: boolean;
  latitude?: number;
  longitude?: number;
  radius: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface AcademicClassFields {
  collegeName: string;
  branch: string;
  semester: string;
  section: string;
  academicYear: string;
  teacherIds: Types.ObjectId[];
  subjectIds: Types.ObjectId[];
  createdBy: Types.ObjectId;
  isActive: boolean;
  geofencing: ClassGeofencing;
  createdAt?: Date;
  updatedAt?: Date;
}

const academicClassSchema = new Schema<AcademicClassFields>(
  {
    collegeName: { type: String, required: true, trim: true, maxlength: 160 },
    branch: { type: String, required: true, trim: true, maxlength: 120 },
    semester: { type: String, required: true, trim: true, maxlength: 40 },
    section: { type: String, required: true, trim: true, maxlength: 40 },
    academicYear: { type: String, required: true, trim: true, maxlength: 20 },
    teacherIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    subjectIds: [{ type: Schema.Types.ObjectId, ref: 'Subject' }],
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    isActive: { type: Boolean, default: true, required: true },
    geofencing: {
      enabled: { type: Boolean, default: false, required: true },
      latitude: { type: Number, min: -90, max: 90 },
      longitude: { type: Number, min: -180, max: 180 },
      radius: { type: Number, default: 50, min: 0.01, max: 50 },
      createdAt: { type: Date },
      updatedAt: { type: Date },
    },
  },
  { timestamps: true }
);

academicClassSchema.index(
  { branch: 1, semester: 1, section: 1, academicYear: 1 },
  { unique: true, partialFilterExpression: { isActive: true } }
);
academicClassSchema.index({ teacherIds: 1, isActive: 1 });

export const AcademicClass =
  (models.AcademicClass as Model<AcademicClassFields> | undefined) ||
  model<AcademicClassFields>('AcademicClass', academicClassSchema);
