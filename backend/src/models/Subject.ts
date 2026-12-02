import { Model, model, models, Schema, Types } from 'mongoose';

export interface SubjectFields {
  code: string;
  name: string;
  type: 'THEORY' | 'PRACTICAL';
  branch: string;
  semester: string;
  academicYear: string;
  weeklyLectures: number;
  createdBy: Types.ObjectId;
  isActive: boolean;
}

const subjectSchema = new Schema<SubjectFields>(
  {
    code: { type: String, required: true, trim: true, uppercase: true, maxlength: 30 },
    name: { type: String, required: true, trim: true, maxlength: 160 },
    type: { type: String, enum: ['THEORY', 'PRACTICAL'], required: true },
    branch: { type: String, required: true, trim: true, maxlength: 120 },
    semester: { type: String, required: true, trim: true, maxlength: 40 },
    academicYear: { type: String, required: true, trim: true, maxlength: 20 },
    weeklyLectures: { type: Number, required: true, min: 1, max: 40 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    isActive: { type: Boolean, default: true, required: true },
  },
  { timestamps: true }
);

subjectSchema.index(
  { code: 1, branch: 1, semester: 1, academicYear: 1 },
  { unique: true }
);

export const Subject =
  (models.Subject as Model<SubjectFields> | undefined) ||
  model<SubjectFields>('Subject', subjectSchema);
