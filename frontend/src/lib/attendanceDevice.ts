const ATTENDANCE_DEVICE_ID_KEY = 'smartattend_attendance_device_id';
const ATTENDANCE_DEVICE_INITIALIZED_KEY = 'smartattend_attendance_device_initialized';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function getStoredAttendanceDeviceId() {
  try {
    const storedId = window.localStorage.getItem(ATTENDANCE_DEVICE_ID_KEY);
    return storedId && UUID_PATTERN.test(storedId) ? storedId : null;
  } catch {
    return null;
  }
}

export function hasAttendanceDeviceIdentityHistory() {
  try {
    return window.localStorage.getItem(ATTENDANCE_DEVICE_INITIALIZED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function createAttendanceDeviceId() {
  const cryptoApi = window.crypto;
  if (typeof cryptoApi?.randomUUID === 'function') return cryptoApi.randomUUID();
  if (typeof cryptoApi?.getRandomValues !== 'function') {
    throw new Error('Secure browser cryptography is unavailable. Open this link in a modern browser.');
  }

  const bytes = cryptoApi.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function storeAttendanceDeviceId(deviceId: string) {
  if (!UUID_PATTERN.test(deviceId)) {
    throw new Error('The server returned an invalid attendance device identity.');
  }
  try {
    window.localStorage.setItem(ATTENDANCE_DEVICE_ID_KEY, deviceId);
    window.localStorage.setItem(ATTENDANCE_DEVICE_INITIALIZED_KEY, 'true');
    return true;
  } catch {
    return false;
  }
}
