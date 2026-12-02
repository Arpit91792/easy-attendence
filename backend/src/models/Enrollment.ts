import { Model, model, models, Schema, Types } from 'mongoose';

export interface EnrollmentFields {
  classId: Types.ObjectId;
  studentId: Types.ObjectId;
  isActive: boolean;
  enrolledAt: Date;
}

const enrollmentSchema = new Schema<EnrollmentFields>(
  {
    classId: { type: Schema.Types.ObjectId, ref: 'AcademicClass', required: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true },
    isActive: { type: Boolean, default: true, required: true },
    enrolledAt: { type: Date, default: Date.now, required: true },
  },
  { timestamps: true }
);

enrollmentSchema.index({ classId: 1, studentId: 1 }, { unique: true });
enrollmentSchema.index({ studentId: 1, isActive: 1 });

export const Enrollment =
  (models.Enrollment as Model<EnrollmentFields> | undefined) ||
  model<EnrollmentFields>('Enrollment', enrollmentSchema);
