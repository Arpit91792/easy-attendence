import { Model, model, models, Schema, Types } from 'mongoose';

export interface StudentPortalLoginChallengeFields {
  challengeId: string;
  challenge: string;
  studentId: Types.ObjectId;
  deviceId: string;
  mode: 'LOGIN' | 'REGISTER';
  expiresAt: Date;
}

const studentPortalLoginChallengeSchema = new Schema<StudentPortalLoginChallengeFields>(
  {
    challengeId: { type: String, required: true, unique: true },
    challenge: { type: String, required: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true },
    deviceId: { type: String, required: true },
    mode: { type: String, enum: ['LOGIN', 'REGISTER'], required: true, default: 'LOGIN' },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

studentPortalLoginChallengeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const StudentPortalLoginChallenge =
  (models.StudentPortalLoginChallenge as Model<StudentPortalLoginChallengeFields> | undefined) ||
  model<StudentPortalLoginChallengeFields>(
    'StudentPortalLoginChallenge',
    studentPortalLoginChallengeSchema
  );
