import { createHash, createHmac, timingSafeEqual } from 'crypto';
import { env } from '../config/env';

export const ATTENDANCE_DEVICE_COOKIE = 'smartattend_device';
export const ATTENDANCE_DEVICE_COOKIE_MAX_AGE = 365 * 24 * 60 * 60 * 1000;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function signDeviceId(deviceId: string) {
  return createHmac('sha256', env.JWT_SECRET)
    .update(`attendance-device:v1:${deviceId.toLowerCase()}`)
    .digest('base64url');
}

export function createAttendanceDeviceCookie(deviceId: string) {
  const normalizedDeviceId = deviceId.toLowerCase();
  return `${normalizedDeviceId}.${signDeviceId(normalizedDeviceId)}`;
}

export function readAttendanceDeviceCookie(cookieValue: string | undefined) {
  if (!cookieValue) return null;
  const [deviceId, signature, extra] = cookieValue.split('.');
  if (
    extra !== undefined ||
    !UUID_PATTERN.test(deviceId || '') ||
    !/^[A-Za-z0-9_-]{43}$/.test(signature || '')
  ) {
    return null;
  }

  const expected = Buffer.from(signDeviceId(deviceId), 'base64url');
  const actual = Buffer.from(signature, 'base64url');
  return actual.length === expected.length && timingSafeEqual(actual, expected)
    ? deviceId.toLowerCase()
    : null;
}

export type AttendanceDeviceIdentityResult =
  | { success: true; deviceId: string; cookieValue?: string }
  | {
      success: false;
      reason: 'DEVICE_IDENTITY_REQUIRED' | 'DEVICE_IDENTITY_MISMATCH';
    };

export function resolveAttendanceDeviceIdentity(
  submittedDeviceId: string | undefined,
  cookieValue: string | undefined,
  allowInitialization: boolean
): AttendanceDeviceIdentityResult {
  const storedDeviceId = readAttendanceDeviceCookie(cookieValue);

  if (cookieValue) {
    if (!storedDeviceId) {
      if (!allowInitialization || !submittedDeviceId) {
        return { success: false, reason: 'DEVICE_IDENTITY_REQUIRED' };
      }
      const normalizedDeviceId = submittedDeviceId.toLowerCase();
      return {
        success: true,
        deviceId: normalizedDeviceId,
        cookieValue: createAttendanceDeviceCookie(normalizedDeviceId),
      };
    }
    if (submittedDeviceId && storedDeviceId !== submittedDeviceId.toLowerCase()) {
      return { success: false, reason: 'DEVICE_IDENTITY_MISMATCH' };
    }
    return { success: true, deviceId: storedDeviceId };
  }

  if (!allowInitialization || !submittedDeviceId) {
    return { success: false, reason: 'DEVICE_IDENTITY_REQUIRED' };
  }

  const normalizedDeviceId = submittedDeviceId.toLowerCase();
  return {
    success: true,
    deviceId: normalizedDeviceId,
    cookieValue: createAttendanceDeviceCookie(normalizedDeviceId),
  };
}

export function hashAttendanceDeviceId(deviceId: string) {
  return createHash('sha256').update(deviceId).digest('hex').slice(0, 12);
}
