import { Model, model, models, Schema, Types } from 'mongoose';

export interface ClassGeofencing {
  enabled: boolean;
  shape?: 'CIRCLE' | 'POLYGON';
  latitude?: number;
  longitude?: number;
  points?: Array<{ latitude: number; longitude: number }>;
  radius: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface AcademicClassFields {
  kind: 'CLASS' | 'EVENT';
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
  eventName?: string;
  eventDescription?: string;
  eventDate?: string;
  venue?: string;
  participantIdentifierLabel?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

const geofencePointSchema = new Schema(
  {
    latitude: { type: Number, required: true, min: -90, max: 90 },
    longitude: { type: Number, required: true, min: -180, max: 180 },
  },
  { _id: false }
);

const academicClassSchema = new Schema<AcademicClassFields>(
  {
    kind: { type: String, enum: ['CLASS', 'EVENT'], default: 'CLASS', required: true },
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
      shape: { type: String, enum: ['CIRCLE', 'POLYGON'] },
      latitude: { type: Number, min: -90, max: 90 },
      longitude: { type: Number, min: -180, max: 180 },
      points: {
        type: [geofencePointSchema],
        default: undefined,
      },
      radius: { type: Number, default: 50, min: 0.01, max: 50 },
      createdAt: { type: Date },
      updatedAt: { type: Date },
    },
    eventName: { type: String, trim: true, maxlength: 160 },
    eventDescription: { type: String, trim: true, maxlength: 1000 },
    eventDate: { type: String, trim: true, maxlength: 40 },
    venue: { type: String, trim: true, maxlength: 160 },
    participantIdentifierLabel: { type: String, trim: true, maxlength: 80 },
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
