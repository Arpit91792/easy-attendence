export interface StudentLocationInput {
  latitude: number;
  longitude: number;
  accuracy: number;
  timestamp: number;
}

export interface GeofenceBoundary {
  latitude: number;
  longitude: number;
  radius: number;
}

export const MIN_GEOFENCE_RADIUS_METERS = 5;
export const MAX_GEOFENCE_RADIUS_METERS = 50;

export function calculateDistanceMeters(
  latitude1: number,
  longitude1: number,
  latitude2: number,
  longitude2: number
) {
  const earthRadius = 6371000;
  const toRadians = (value: number) => value * Math.PI / 180;
  const dLat = toRadians(latitude2 - latitude1);
  const dLon = toRadians(longitude2 - longitude1);
  const lat1 = toRadians(latitude1);
  const lat2 = toRadians(latitude2);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * earthRadius * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function isLocationWithinGeofence(
  location: Pick<StudentLocationInput, 'latitude' | 'longitude'>,
  geofence: GeofenceBoundary
) {
  return calculateDistanceMeters(
    geofence.latitude,
    geofence.longitude,
    location.latitude,
    location.longitude
  ) <= geofence.radius;
}

export function validateLocationInput(location: StudentLocationInput, maxAgeMs: number, maxAccuracy: number): string | null {
  if (
    !Number.isFinite(location.latitude) ||
    !Number.isFinite(location.longitude) ||
    location.latitude < -90 ||
    location.latitude > 90 ||
    location.longitude < -180 ||
    location.longitude > 180
  ) {
    return 'INVALID_LOCATION';
  }
  if (!Number.isFinite(location.accuracy) || location.accuracy < 0 || location.accuracy > 10000) {
    return 'INVALID_LOCATION_ACCURACY';
  }
  if (!Number.isFinite(location.timestamp) || location.timestamp <= 0) {
    return 'INVALID_LOCATION_TIMESTAMP';
  }
  const age = Date.now() - location.timestamp;
  if (age > maxAgeMs || age < -5000) {
    return 'STALE_LOCATION';
  }
  if (location.accuracy > maxAccuracy) {
    return 'POOR_GPS_ACCURACY';
  }
  return null;
}
