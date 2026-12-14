import { HydratedDocument, Model, model, models, Schema } from 'mongoose';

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
}

export type StudentDocument = HydratedDocument<StudentFields>;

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
  },
  { timestamps: true }
);

studentSchema.index(
  { enrollmentNo: 1 },
  { unique: true, partialFilterExpression: { isActive: true } }
);

export const Student =
  (models.Student as Model<StudentFields> | undefined) ||
  model<StudentFields>('Student', studentSchema);
