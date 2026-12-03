const ATTENDANCE_DEVICE_ID_KEY = 'smartattend_attendance_device_id';
const ATTENDANCE_DEVICE_INITIALIZED_KEY = 'smartattend_attendance_device_initialized';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function getStoredAttendanceDeviceId() {
  const storedId = window.localStorage.getItem(ATTENDANCE_DEVICE_ID_KEY);
  return storedId && UUID_PATTERN.test(storedId) ? storedId : null;
}

export function hasAttendanceDeviceIdentityHistory() {
  return window.localStorage.getItem(ATTENDANCE_DEVICE_INITIALIZED_KEY) === 'true';
}

export function createAttendanceDeviceId() {
  return window.crypto.randomUUID();
}

export function storeAttendanceDeviceId(deviceId: string) {
  if (!UUID_PATTERN.test(deviceId)) {
    throw new Error('The server returned an invalid attendance device identity.');
  }
  window.localStorage.setItem(ATTENDANCE_DEVICE_ID_KEY, deviceId);
  window.localStorage.setItem(ATTENDANCE_DEVICE_INITIALIZED_KEY, 'true');
}
