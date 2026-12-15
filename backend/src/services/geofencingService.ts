export interface StudentLocationInput {
  latitude: number;
  longitude: number;
  accuracy: number;
  timestamp: number;
}

export interface GeofencePoint {
  latitude: number;
  longitude: number;
}

export type GeofenceBoundary =
  | {
      shape: 'CIRCLE';
      latitude: number;
      longitude: number;
      radius: number;
    }
  | {
      shape: 'POLYGON';
      points: [GeofencePoint, GeofencePoint, GeofencePoint, GeofencePoint];
    };

export function isValidGeofencePolygon(points: GeofencePoint[]): points is [
  GeofencePoint,
  GeofencePoint,
  GeofencePoint,
  GeofencePoint,
] {
  if (
    points.length !== 4 ||
    points.some(({ latitude, longitude }) =>
      !Number.isFinite(latitude) ||
      latitude < -90 ||
      latitude > 90 ||
      !Number.isFinite(longitude) ||
      longitude < -180 ||
      longitude > 180
    )
  ) {
    return false;
  }

  const distinct = new Set(points.map(({ latitude, longitude }) => `${latitude},${longitude}`));
  if (distinct.size !== 4) return false;

  const cross = (a: GeofencePoint, b: GeofencePoint, c: GeofencePoint) =>
    (b.longitude - a.longitude) * (c.latitude - a.latitude) -
    (b.latitude - a.latitude) * (c.longitude - a.longitude);
  const onSegment = (a: GeofencePoint, b: GeofencePoint, point: GeofencePoint) =>
    Math.abs(cross(a, b, point)) < 1e-12 &&
    point.longitude >= Math.min(a.longitude, b.longitude) - 1e-12 &&
    point.longitude <= Math.max(a.longitude, b.longitude) + 1e-12 &&
    point.latitude >= Math.min(a.latitude, b.latitude) - 1e-12 &&
    point.latitude <= Math.max(a.latitude, b.latitude) + 1e-12;
  const intersects = (
    a: GeofencePoint,
    b: GeofencePoint,
    c: GeofencePoint,
    d: GeofencePoint
  ) => {
    const abC = cross(a, b, c);
    const abD = cross(a, b, d);
    const cdA = cross(c, d, a);
    const cdB = cross(c, d, b);
    if (abC * abD < 0 && cdA * cdB < 0) return true;
    return (
      onSegment(a, b, c) ||
      onSegment(a, b, d) ||
      onSegment(c, d, a) ||
      onSegment(c, d, b)
    );
  };

  if (
    intersects(points[0], points[1], points[2], points[3]) ||
    intersects(points[1], points[2], points[3], points[0])
  ) {
    return false;
  }

  const origin = points[0];
  const twiceArea = points.slice(1, -1).reduce((area, point, index) => {
    const next = points[index + 2];
    return area + cross(origin, point, next);
  }, 0);
  if (Math.abs(twiceArea) <= 1e-12) return false;

  return points.every((point, index) =>
    points.slice(index + 1).every((other) =>
      calculateDistanceMeters(
        point.latitude,
        point.longitude,
        other.latitude,
        other.longitude
      ) <= 100
    )
  );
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
  if (geofence.shape === 'CIRCLE') {
    return calculateDistanceMeters(
      geofence.latitude,
      geofence.longitude,
      location.latitude,
      location.longitude
    ) <= geofence.radius;
  }

  let inside = false;
  for (let index = 0, previous = geofence.points.length - 1; index < geofence.points.length; previous = index++) {
    const currentPoint = geofence.points[index];
    const previousPoint = geofence.points[previous];
    const edgeCross =
      (location.longitude - previousPoint.longitude) *
        (currentPoint.latitude - previousPoint.latitude) -
      (location.latitude - previousPoint.latitude) *
        (currentPoint.longitude - previousPoint.longitude);
    const onSegment =
      Math.abs(edgeCross) < 1e-10 &&
      location.longitude >= Math.min(previousPoint.longitude, currentPoint.longitude) - 1e-10 &&
      location.longitude <= Math.max(previousPoint.longitude, currentPoint.longitude) + 1e-10 &&
      location.latitude >= Math.min(previousPoint.latitude, currentPoint.latitude) - 1e-10 &&
      location.latitude <= Math.max(previousPoint.latitude, currentPoint.latitude) + 1e-10;
    if (onSegment) return true;

    const crossesLatitude = (currentPoint.latitude > location.latitude) !==
      (previousPoint.latitude > location.latitude);
    if (
      crossesLatitude &&
      location.longitude <
        ((previousPoint.longitude - currentPoint.longitude) *
          (location.latitude - currentPoint.latitude)) /
          (previousPoint.latitude - currentPoint.latitude) +
          currentPoint.longitude
    ) {
      inside = !inside;
    }
  }
  return inside;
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
