import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AttendanceRecord } from '../src/models/AttendanceRecord';
import { Student } from '../src/models/Student';
import { calculateDistanceMeters, validateLocationInput } from '../src/services/geofencingService';
import { classifyAttendanceConflict } from '../src/services/attendanceConflict';
import {
  calculateAttendanceTotals,
  hashStudentCredential,
  normalizeEnrollmentNumber,
} from '../src/services/studentPortalService';
import {
  AttendanceWorkflowError,
  canReuseQrCodeUse,
  createQrCode,
  createStudentAttendanceUrl,
  validateQrCode,
} from '../src/services/attendanceSessionService';
import {
  createAttendanceDeviceCookie,
  readAttendanceDeviceCookie,
  resolveAttendanceDeviceIdentity,
} from '../src/services/attendanceDeviceIdentity';

const sessionX = 'session-x';
const sessionY = 'session-y';
const deviceA = 'a4d77cab-b61c-44b2-9aa4-68a7e8f91d0a';
const deviceB = 'b4d77cab-b61c-44b2-9aa4-68a7e8f91d0a';
const student1 = 'student-1';
const student2 = 'student-2';

test('student device credentials are hashed and enrollment values are normalized', () => {
  const rawDeviceCredential = 'random-device-secret';
  const credentialHash = hashStudentCredential(rawDeviceCredential);

  assert.notEqual(credentialHash, rawDeviceCredential);
  assert.match(credentialHash, /^[a-f\d]{64}$/);
  assert.equal(normalizeEnrollmentNumber(' 0133cs241066 '), '0133CS241066');
  assert.equal(Student.schema.path('studentDeviceTokenHash').options.select, false);
  assert.ok(Student.schema.indexes().some(([keys, options]) =>
    keys.studentDeviceTokenHash === 1 &&
    options.unique === true &&
    options.partialFilterExpression?.studentDeviceTokenHash?.$type === 'string'
  ));
});

test('student attendance totals use unique completed sessions and count missing marks as absent', () => {
  assert.deepEqual(
    calculateAttendanceTotals(
      ['session-a', 'session-b', 'session-a'],
      [
        { sessionId: 'session-a', status: 'PRESENT' },
        { sessionId: 'session-a', status: 'PRESENT' },
        { sessionId: 'session-b', status: 'ABSENT' },
        { sessionId: 'unrelated', status: 'PRESENT' },
      ]
    ),
    {
      totalSessions: 2,
      presentCount: 1,
      absentCount: 1,
      attendancePercentage: 50,
    }
  );
  assert.deepEqual(calculateAttendanceTotals([], []), {
    totalSessions: 0,
    presentCount: 0,
    absentCount: 0,
    attendancePercentage: 0,
  });
});

interface TestRecord {
  sessionId: string;
  deviceId: string;
  studentId: string;
  status: 'PRESENT';
}

class UniqueAttendanceStore {
  readonly records: TestRecord[] = [];

  findStudent(sessionId: string, studentId: string) {
    return this.records.find((record) => record.sessionId === sessionId && record.studentId === studentId) || null;
  }

  findDevice(sessionId: string, deviceId: string) {
    return this.records.find((record) => record.sessionId === sessionId && record.deviceId === deviceId) || null;
  }

  async insert(record: TestRecord) {
    if (this.findDevice(record.sessionId, record.deviceId) || this.findStudent(record.sessionId, record.studentId)) {
      throw Object.assign(new Error('duplicate key'), { code: 11000 });
    }
    this.records.push(record);
  }
}

async function submit(
  store: UniqueAttendanceStore,
  sessionId: string,
  deviceId: string,
  studentId: string
) {
  const conflict = classifyAttendanceConflict(
    store.findStudent(sessionId, studentId),
    store.findDevice(sessionId, deviceId),
    studentId
  );
  if (conflict) return conflict.kind;

  await Promise.resolve();
  try {
    await store.insert({ sessionId, deviceId, studentId, status: 'PRESENT' });
    return 'ACCEPTED';
  } catch (error) {
    if (!(error instanceof Error) || !('code' in error) || error.code !== 11000) throw error;
    const duplicateConflict = classifyAttendanceConflict(
      store.findStudent(sessionId, studentId),
      store.findDevice(sessionId, deviceId),
      studentId
    );
    return duplicateConflict?.kind ?? 'STUDENT_ALREADY_MARKED';
  }
}

test('one device cannot mark two students in the same session', async () => {
  const store = new UniqueAttendanceStore();
  assert.equal(await submit(store, sessionX, deviceA, student1), 'ACCEPTED');
  assert.equal(await submit(store, sessionX, deviceA, student2), 'DEVICE_ALREADY_USED');
});

test('different devices may mark different students in the same session', async () => {
  const store = new UniqueAttendanceStore();
  assert.equal(await submit(store, sessionX, deviceA, student1), 'ACCEPTED');
  assert.equal(await submit(store, sessionX, deviceB, student2), 'ACCEPTED');
});

test('the same student cannot mark twice in the same session', async () => {
  const store = new UniqueAttendanceStore();
  assert.equal(await submit(store, sessionX, deviceA, student1), 'ACCEPTED');
  assert.equal(await submit(store, sessionX, deviceB, student1), 'STUDENT_ALREADY_MARKED');
});

test('a device may mark attendance in a different session', async () => {
  const store = new UniqueAttendanceStore();
  assert.equal(await submit(store, sessionX, deviceA, student1), 'ACCEPTED');
  assert.equal(await submit(store, sessionY, deviceA, student2), 'ACCEPTED');
});

test('concurrent submissions on one device accept only one student', async () => {
  const store = new UniqueAttendanceStore();
  const results = await Promise.all([
    submit(store, sessionX, deviceA, student1),
    submit(store, sessionX, deviceA, student2),
  ]);
  assert.equal(results.filter((result) => result === 'ACCEPTED').length, 1);
  assert.equal(results.filter((result) => result === 'DEVICE_ALREADY_USED').length, 1);
  assert.equal(store.records.length, 1);
});

test('a signed cookie restores the same identity when localStorage is unavailable', () => {
  const cookie = createAttendanceDeviceCookie(deviceA);
  assert.equal(readAttendanceDeviceCookie(cookie), deviceA);
  assert.deepEqual(resolveAttendanceDeviceIdentity(undefined, cookie, false), {
    success: true,
    deviceId: deviceA,
  });
});

test('a missing or substituted browser identity requires explicit recovery', () => {
  const cookie = createAttendanceDeviceCookie(deviceA);
  assert.deepEqual(resolveAttendanceDeviceIdentity(deviceB, cookie, false), {
    success: false,
    reason: 'DEVICE_IDENTITY_MISMATCH',
  });
  assert.deepEqual(resolveAttendanceDeviceIdentity(deviceA, undefined, false), {
    success: false,
    reason: 'DEVICE_IDENTITY_REQUIRED',
  });
  assert.deepEqual(resolveAttendanceDeviceIdentity(undefined, undefined, true), {
    success: false,
    reason: 'DEVICE_IDENTITY_REQUIRED',
  });
  assert.deepEqual(resolveAttendanceDeviceIdentity(deviceA, undefined, true), {
    success: true,
    deviceId: deviceA,
    cookieValue: createAttendanceDeviceCookie(deviceA),
  });
});

test('reopening a QR is allowed only for the browser identity that consumed it', () => {
  const originalDeviceHash = 'hash-a';
  assert.equal(canReuseQrCodeUse(originalDeviceHash, originalDeviceHash), true);
  assert.equal(canReuseQrCodeUse(originalDeviceHash, 'hash-b'), false);
  assert.equal(canReuseQrCodeUse(undefined, originalDeviceHash), false);
});

test('the attendance schema declares both required compound unique indexes', () => {
  const indexes = AttendanceRecord.schema.indexes();
  assert.ok(indexes.some(([keys, options]) =>
    keys.sessionId === 1 &&
    keys.deviceId === 1 &&
    options.unique === true &&
    options.partialFilterExpression?.deviceId?.$type === 'string'
  ));
  assert.ok(indexes.some(([keys, options]) =>
    keys.sessionId === 1 &&
    keys.studentId === 1 &&
    options.unique === true
  ));
});

test('QR codes from one session validate only against that session ID', () => {
  const tokenHash = 'f'.repeat(64);
  const timestamp = Date.now();
  const qrOne = createQrCode(sessionX, tokenHash, timestamp);
  const qrTwo = createQrCode(sessionX, tokenHash, timestamp + 1_000);

  assert.equal(validateQrCode(sessionX, tokenHash, qrOne), timestamp);
  assert.equal(validateQrCode(sessionX, tokenHash, qrTwo), timestamp + 1_000);
  assert.throws(
    () => validateQrCode(sessionY, tokenHash, qrOne),
    (error) => error instanceof AttendanceWorkflowError && error.code === 'QR_CODE_INVALID'
  );
});

test('a forged QR signature is rejected', () => {
  const tokenHash = 'f'.repeat(64);
  const qrCode = `${Date.now()}.${'A'.repeat(43)}`;

  assert.throws(
    () => validateQrCode(sessionX, tokenHash, qrCode),
    (error) => error instanceof AttendanceWorkflowError && error.code === 'QR_CODE_INVALID'
  );
});

test('attendance QR URLs use the student attendance route and session reference', () => {
  const url = new URL(createStudentAttendanceUrl(
    'https://easy-attendence-frontend.vercel.app',
    sessionX,
    'session-public-token'
  ));
  assert.equal(url.pathname, `/attendance/${sessionX}`);
  assert.equal(url.searchParams.get('token'), 'session-public-token');
});

test('an expired QR code returns the stable QR_EXPIRED error code', () => {
  const tokenHash = 'f'.repeat(64);
  const expiredTimestamp = Date.now() - 11_000;
  const qrCode = createQrCode(sessionX, tokenHash, expiredTimestamp);

  assert.throws(
    () => validateQrCode(sessionX, tokenHash, qrCode),
    (error) => error instanceof AttendanceWorkflowError && error.code === 'QR_EXPIRED'
  );
});

test('Haversine accepts points inside and exactly on a 50 metre boundary', () => {
  const distance = calculateDistanceMeters(23.2599, 77.4126, 23.2599, 77.4131);
  assert.ok(distance > 0);
  assert.ok(distance < 100);
  assert.ok(Math.abs(calculateDistanceMeters(23.2599, 77.4126, 23.2599, 77.4126)) < 0.001);

  const boundaryLatitude = 23.2599 + (50 / 6371000) * (180 / Math.PI);
  assert.ok(calculateDistanceMeters(23.2599, 77.4126, boundaryLatitude, 77.4126) <= 50.001);
  assert.ok(calculateDistanceMeters(23.2599, 77.4126, boundaryLatitude + 0.001, 77.4126) > 50);
});

test('GPS location rejects stale and inaccurate readings', () => {
  assert.equal(validateLocationInput({
    latitude: 23.2599,
    longitude: 77.4126,
    accuracy: 31,
    timestamp: Date.now(),
  }, 120000, 30), 'POOR_GPS_ACCURACY');
  assert.equal(validateLocationInput({
    latitude: 23.2599,
    longitude: 77.4126,
    accuracy: 10,
    timestamp: Date.now() - 121000,
  }, 120000, 30), 'STALE_LOCATION');
  assert.equal(validateLocationInput({
    latitude: 91,
    longitude: 77,
    accuracy: 10,
    timestamp: Date.now(),
  }, 120000, 30), 'INVALID_LOCATION');
});
