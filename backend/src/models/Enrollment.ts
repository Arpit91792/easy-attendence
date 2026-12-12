import { Model, model, models, Schema, Types } from 'mongoose';

export interface EnrollmentFields {
  classId: Types.ObjectId;
  studentId: Types.ObjectId;
  isActive: boolean;
  enrolledAt: Date;
  participantIdentifier?: string;
  participantIdentifierKey?: string;
}

const enrollmentSchema = new Schema<EnrollmentFields>(
  {
    classId: { type: Schema.Types.ObjectId, ref: 'AcademicClass', required: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true },
    isActive: { type: Boolean, default: true, required: true },
    enrolledAt: { type: Date, default: Date.now, required: true },
    participantIdentifier: { type: String, trim: true, maxlength: 120 },
    participantIdentifierKey: { type: String, trim: true, maxlength: 120 },
  },
  { timestamps: true }
);

enrollmentSchema.index({ classId: 1, studentId: 1 }, { unique: true });
enrollmentSchema.index({ studentId: 1, isActive: 1 });
enrollmentSchema.index(
  { classId: 1, participantIdentifierKey: 1 },
  {
    unique: true,
    partialFilterExpression: {
      isActive: true,
      participantIdentifierKey: { $type: 'string' },
    },
  }
);

export const Enrollment =
  (models.Enrollment as Model<EnrollmentFields> | undefined) ||
  model<EnrollmentFields>('Enrollment', enrollmentSchema);
