const ATTENDANCE_DEVICE_ID_KEY = 'smartattend_attendance_device_id';
const ATTENDANCE_DEVICE_INITIALIZED_KEY = 'smartattend_attendance_device_initialized';
const STORAGE_PROBE_KEY = 'smartattend_attendance_storage_probe';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface AttendanceDeviceStorageState {
  available: boolean;
  deviceId: string | null;
  previouslyInitialized: boolean;
}

export function isSecureAttendanceContext() {
  return window.isSecureContext;
}

export function getAttendanceDeviceStorageState(): AttendanceDeviceStorageState {
  try {
    const storage = window.localStorage;
    const previousProbe = storage.getItem(STORAGE_PROBE_KEY);
    storage.setItem(STORAGE_PROBE_KEY, 'available');
    const writable = storage.getItem(STORAGE_PROBE_KEY) === 'available';
    if (previousProbe === null) {
      storage.removeItem(STORAGE_PROBE_KEY);
    } else {
      storage.setItem(STORAGE_PROBE_KEY, previousProbe);
    }
    if (!writable) {
      return { available: false, deviceId: null, previouslyInitialized: false };
    }

    const storedId = storage.getItem(ATTENDANCE_DEVICE_ID_KEY);
    return {
      available: true,
      deviceId: storedId && UUID_PATTERN.test(storedId) ? storedId : null,
      previouslyInitialized:
        storage.getItem(ATTENDANCE_DEVICE_INITIALIZED_KEY) === 'true',
    };
  } catch {
    return { available: false, deviceId: null, previouslyInitialized: false };
  }
}

export function createAttendanceDeviceId() {
  if (!isSecureAttendanceContext()) {
    throw new Error('Attendance identity requires a secure HTTPS connection. Reopen the official attendance link over HTTPS.');
  }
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
    const storage = window.localStorage;
    storage.setItem(ATTENDANCE_DEVICE_ID_KEY, deviceId);
    storage.setItem(ATTENDANCE_DEVICE_INITIALIZED_KEY, 'true');
    return (
      storage.getItem(ATTENDANCE_DEVICE_ID_KEY) === deviceId &&
      storage.getItem(ATTENDANCE_DEVICE_INITIALIZED_KEY) === 'true'
    );
  } catch {
    return false;
  }
}
