import { Model, model, models, Schema, Types } from 'mongoose';

export interface AuditLogFields {
  actorId: Types.ObjectId;
  action: string;
  entityType: string;
  entityId: string;
  reason?: string;
  details?: Record<string, unknown>;
}

const auditLogSchema = new Schema<AuditLogFields>(
  {
    actorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    action: { type: String, required: true, maxlength: 80 },
    entityType: { type: String, required: true, maxlength: 80 },
    entityId: { type: String, required: true, maxlength: 128 },
    reason: { type: String, trim: true, maxlength: 500 },
    details: { type: Schema.Types.Mixed },
  },
  { timestamps: true }
);

auditLogSchema.index({ entityType: 1, entityId: 1, createdAt: -1 });
auditLogSchema.index({ actorId: 1, createdAt: -1 });

export const AuditLog =
  (models.AuditLog as Model<AuditLogFields> | undefined) ||
  model<AuditLogFields>('AuditLog', auditLogSchema);
