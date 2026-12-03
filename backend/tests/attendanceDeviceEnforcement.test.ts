import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AttendanceRecord } from '../src/models/AttendanceRecord';
import { classifyAttendanceConflict } from '../src/services/attendanceConflict';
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
    return duplicateConflict?.kind ?? 'ALREADY_MARKED';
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
  assert.equal(await submit(store, sessionX, deviceB, student1), 'ALREADY_MARKED');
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

test('the browser-bound signature rejects a substituted device ID', () => {
  const cookie = createAttendanceDeviceCookie(deviceA);
  assert.equal(readAttendanceDeviceCookie(cookie), deviceA);
  assert.deepEqual(resolveAttendanceDeviceIdentity(undefined, cookie, false), {
    success: true,
    deviceId: deviceA,
  });
  assert.deepEqual(resolveAttendanceDeviceIdentity(deviceB, cookie, false), {
    success: false,
    reason: 'DEVICE_ID_MISMATCH',
  });
  assert.deepEqual(resolveAttendanceDeviceIdentity(deviceA, undefined, false), {
    success: false,
    reason: 'DEVICE_ID_UNVERIFIED',
  });
  assert.deepEqual(resolveAttendanceDeviceIdentity(undefined, undefined, true), {
    success: false,
    reason: 'DEVICE_ID_UNVERIFIED',
  });
  assert.deepEqual(resolveAttendanceDeviceIdentity(deviceA, undefined, true), {
    success: true,
    deviceId: deviceA,
    cookieValue: createAttendanceDeviceCookie(deviceA),
  });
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
