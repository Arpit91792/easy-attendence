const ATTENDANCE_DEVICE_ID_KEY = 'smartattend_attendance_device_id';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STUDENT_ID_PATTERN = /^[0-9a-f]{24}$/i;

export function getAttendanceDeviceId() {
  const storedId = window.localStorage.getItem(ATTENDANCE_DEVICE_ID_KEY);
  if (storedId && UUID_PATTERN.test(storedId)) return storedId;

  const deviceId = window.crypto.randomUUID();
  window.localStorage.setItem(ATTENDANCE_DEVICE_ID_KEY, deviceId);
  return deviceId;
}

function getStudentIdKey(sessionId: string) {
  return `smartattend_attendance_student:${sessionId}`;
}

export function getAttendanceStudentId(sessionId: string) {
  const studentId = window.localStorage.getItem(getStudentIdKey(sessionId));
  return studentId && STUDENT_ID_PATTERN.test(studentId) ? studentId : null;
}

export function rememberAttendanceStudent(sessionId: string, studentId: string) {
  if (STUDENT_ID_PATTERN.test(studentId)) {
    window.localStorage.setItem(getStudentIdKey(sessionId), studentId);
  }
}
