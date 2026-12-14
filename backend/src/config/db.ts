import { createHash } from 'crypto';
import mongoose from 'mongoose';
import { AcademicClass } from '../models/AcademicClass';
import { AttendanceQrCodeUse } from '../models/AttendanceQrCodeUse';
import { AttendanceRecord } from '../models/AttendanceRecord';
import { AttendanceSession } from '../models/AttendanceSession';
import { AuditLog } from '../models/AuditLog';
import { Enrollment } from '../models/Enrollment';
import { Student } from '../models/Student';
import { StudentDevice } from '../models/StudentDevice';
import { StudentPortalLoginChallenge } from '../models/StudentPortalLoginChallenge';
import { Subject } from '../models/Subject';
import { env } from './env';

function hasRequiredAttendanceIndexes(
  indexes: Awaited<ReturnType<typeof AttendanceRecord.listIndexes>>
) {
  const deviceIndexVerified = indexes.some(
    (index) =>
      index.unique === true &&
      index.key.sessionId === 1 &&
      index.key.deviceId === 1 &&
      Object.keys(index.key).length === 2 &&
      index.partialFilterExpression?.deviceId?.$type === 'string'
  );
  const studentIndexVerified = indexes.some(
    (index) =>
      index.unique === true &&
      index.key.sessionId === 1 &&
      index.key.studentId === 1 &&
      Object.keys(index.key).length === 2
  );
  return deviceIndexVerified && studentIndexVerified;
}

async function auditAttendanceRecordsBeforeIndexCreation() {
  const db = mongoose.connection.db;
  if (!db) throw new Error('MongoDB connection is not available for attendance index audit.');

  const collection = AttendanceRecord.collection;
  const collectionExists = await db
    .listCollections({ name: collection.collectionName }, { nameOnly: true })
    .hasNext();
  if (!collectionExists) return;

  interface DuplicateGroup {
    _id: { sessionId: string; deviceId?: string; studentId?: unknown };
    count: number;
  }

  const [deviceDuplicates, studentDuplicates, missingDeviceIdCount] = await Promise.all([
    collection
      .aggregate<DuplicateGroup>([
        { $match: { deviceId: { $type: 'string' } } },
        {
          $group: {
            _id: { sessionId: '$sessionId', deviceId: '$deviceId' },
            count: { $sum: 1 },
          },
        },
        { $match: { count: { $gt: 1 } } },
      ])
      .toArray(),
    collection
      .aggregate<DuplicateGroup>([
        { $group: { _id: { sessionId: '$sessionId', studentId: '$studentId' }, count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
      ])
      .toArray(),
    collection.countDocuments({
      $or: [{ deviceId: { $exists: false } }, { deviceId: null }, { deviceId: '' }],
    }),
  ]);

  if (missingDeviceIdCount > 0) {
    console.warn(
      `[DB] ${missingDeviceIdCount} historical attendance records have no device ID; no backfill was attempted.`
    );
  }

  if (deviceDuplicates.length > 0 || studentDuplicates.length > 0) {
    console.error('[DB] Attendance index conflicts found; historical records were not changed.', {
      duplicateDeviceGroups: deviceDuplicates.map((group) => ({
        sessionId: group._id.sessionId,
        deviceHash: group._id.deviceId
          ? createHash('sha256').update(group._id.deviceId).digest('hex').slice(0, 12)
          : undefined,
        count: group.count,
      })),
      duplicateStudentGroups: studentDuplicates.map((group) => ({
        sessionId: group._id.sessionId,
        count: group.count,
      })),
    });
    throw new Error('Review duplicate attendance records before creating unique attendance indexes.');
  }
}

async function migrateActiveRecordIndexes() {
  const db = mongoose.connection.db;
  if (!db) throw new Error('MongoDB connection is not available for index migration.');

  const indexMigrations = [
    {
      collectionName: AcademicClass.collection.collectionName,
      indexName: 'branch_1_semester_1_section_1_academicYear_1',
      activeOnly: true,
    },
    {
      collectionName: Student.collection.collectionName,
      indexName: 'enrollmentNo_1',
      activeOnly: true,
    },
    {
      collectionName: StudentDevice.collection.collectionName,
      indexName: 'deviceId_1',
      activeOnly: true,
    },
    {
      collectionName: Student.collection.collectionName,
      indexName: 'rollNumber_1_branch_1_semester_1_section_1_academicYear_1',
      activeOnly: false,
    },
  ];

  for (const migration of indexMigrations) {
    const collectionExists = await db
      .listCollections({ name: migration.collectionName }, { nameOnly: true })
      .hasNext();
    if (!collectionExists) continue;

    const collection = db.collection(migration.collectionName);
    const indexes = await collection.indexes();
    const index = indexes.find((item) => item.name === migration.indexName);
    if (!index) continue;

    const partialFilter = index.partialFilterExpression;
    const isActiveOnly =
      typeof partialFilter === 'object' &&
      partialFilter !== null &&
      Object.keys(partialFilter).length === 1 &&
      partialFilter.isActive === true;
    const indexIsCurrent = migration.activeOnly
      ? index.unique === true && isActiveOnly
      : false;
    if (indexIsCurrent) continue;

    try {
      await collection.dropIndex(migration.indexName);
    } catch (error) {
      if (
        typeof error !== 'object' ||
        error === null ||
        !('code' in error) ||
        error.code !== 27
      ) {
        throw error;
      }
    }
  }

  const enrollmentCollectionExists = await db
    .listCollections({ name: Enrollment.collection.collectionName }, { nameOnly: true })
    .hasNext();
  if (enrollmentCollectionExists) {
    const removedStudentIds = await Enrollment.distinct('studentId', { isActive: false });
    if (removedStudentIds.length > 0) {
      const activeStudentIds = await Enrollment.distinct('studentId', { isActive: true });
      const noLongerEnrolledStudentIds = removedStudentIds.filter(
        (studentId) => !activeStudentIds.some((activeStudentId) => activeStudentId.equals(studentId))
      );
      await Student.updateMany(
        { _id: { $in: noLongerEnrolledStudentIds }, isActive: true },
        { $set: { isActive: false } }
      );
      if (noLongerEnrolledStudentIds.length > 0) {
        await StudentDevice.updateMany(
          { studentId: { $in: noLongerEnrolledStudentIds }, isActive: true },
          { $set: { isActive: false, revokedAt: new Date() } }
        );
      }
    }
  }
}

export async function connectDatabase(): Promise<boolean> {
  if (!env.MONGODB_URI) {
    if (env.LOCAL_AUTH_ENABLED && env.NODE_ENV === 'development') {
      console.warn(
        '[DB] MONGODB_URI is not configured; starting in local development authentication mode.'
      );
      return false;
    }
    throw new Error('MONGODB_URI is required. Configure a MongoDB Atlas connection before starting SmartAttend.');
  }
  if (!env.MONGODB_URI.startsWith('mongodb+srv://')) {
    throw new Error('SmartAttend requires a MongoDB Atlas SRV connection string (mongodb+srv://).');
  }

  try {
    await mongoose.connect(env.MONGODB_URI, { autoIndex: false });
    await migrateActiveRecordIndexes();
    const db = mongoose.connection.db;
    if (!db) throw new Error('MongoDB connection is not available for attendance index verification.');
    const attendanceCollectionExists = await db
      .listCollections(
        { name: AttendanceRecord.collection.collectionName },
        { nameOnly: true }
      )
      .hasNext();
    const existingAttendanceIndexes = attendanceCollectionExists
      ? await AttendanceRecord.listIndexes()
      : [];
    if (!hasRequiredAttendanceIndexes(existingAttendanceIndexes)) {
      await auditAttendanceRecordsBeforeIndexCreation();
    }
    await Promise.all([
      AcademicClass.createIndexes(),
      AttendanceQrCodeUse.createIndexes(),
      AttendanceSession.createIndexes(),
      AuditLog.createIndexes(),
      Enrollment.createIndexes(),
      Student.createIndexes(),
      StudentDevice.createIndexes(),
      StudentPortalLoginChallenge.createIndexes(),
      Subject.createIndexes(),
    ]);
    await AttendanceRecord.createIndexes();
    const attendanceIndexes = await AttendanceRecord.listIndexes();
    if (!hasRequiredAttendanceIndexes(attendanceIndexes)) {
      throw new Error('MongoDB attendance uniqueness indexes are missing or misconfigured.');
    }
    console.log('[DB] Attendance uniqueness indexes verified');
    console.log('[DB] Connected to MongoDB');
    return true;
  } catch (error) {
    console.error('[DB] MongoDB connection failed:', error);
    throw error;
  }
}
