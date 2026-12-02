import { Model, model, models, Schema, Types } from 'mongoose';

export interface UserSessionFields {
  userId: Types.ObjectId;
  tokenHash: string;
  expiresAt: Date;
  revokedAt?: Date;
  userAgent?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

const userSessionSchema = new Schema<UserSessionFields>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    tokenHash: { type: String, required: true, select: false },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    userAgent: { type: String, maxlength: 512 },
  },
  { timestamps: true }
);

userSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const UserSession =
  (models.UserSession as Model<UserSessionFields> | undefined) ||
  model<UserSessionFields>('UserSession', userSessionSchema);
