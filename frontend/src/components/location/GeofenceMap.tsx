import { useEffect, useRef, useState } from 'react';
import { LocateFixed, MapPin, RotateCcw, Search } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';

interface LeafletMarker {
  setLatLng(value: [number, number]): void;
  addTo(map: LeafletMap): LeafletMarker;
  remove(): void;
  dragging?: { enable(): void };
  on(event: string, handler: (event: { target: LeafletMarker }) => void): LeafletMarker;
  getLatLng(): { lat: number; lng: number };
}

interface LeafletCircle {
  setLatLng(value: [number, number]): void;
  setRadius(value: number): void;
  addTo(map: LeafletMap): LeafletCircle;
  remove(): void;
}

interface LeafletPolygon {
  setLatLngs(value: [number, number][]): void;
  addTo(map: LeafletMap): LeafletPolygon;
  remove(): void;
}

interface LeafletMap {
  setView(value: [number, number], zoom: number): LeafletMap;
  remove(): void;
  on(event: string, handler: (event: { latlng: { lat: number; lng: number } }) => void): LeafletMap;
}

interface LeafletApi {
  map(element: HTMLDivElement): LeafletMap;
  tileLayer(url: string, options: Record<string, unknown>): { addTo(map: LeafletMap): unknown };
  marker(value: [number, number], options?: Record<string, unknown>): LeafletMarker;
  circle(value: [number, number], options: Record<string, unknown>): LeafletCircle;
  polygon(value: [number, number][], options: Record<string, unknown>): LeafletPolygon;
}

declare global {
  interface Window {
    L?: LeafletApi;
  }
}

export interface GeofencePoint {
  latitude: number;
  longitude: number;
}

export interface GeofenceValue {
  shape: 'CIRCLE' | 'POLYGON';
  latitude: number | null;
  longitude: number | null;
  points: GeofencePoint[];
  radius: number;
}

export function GeofenceMap({
  value,
  onChange,
}: {
  value: GeofenceValue;
  onChange: (value: GeofenceValue) => void;
}) {
  const mapElement = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const markerRef = useRef<LeafletMarker | null>(null);
  const pointMarkersRef = useRef<LeafletMarker[]>([]);
  const circleRef = useRef<LeafletCircle | null>(null);
  const polygonRef = useRef<LeafletPolygon | null>(null);
  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const [search, setSearch] = useState('');
  const [message, setMessage] = useState('');

  valueRef.current = value;
  onChangeRef.current = onChange;

  const selectLocation = (latitude: number, longitude: number) => {
    onChangeRef.current({ ...valueRef.current, latitude, longitude });
  };

  const centerMap = (latitude: number, longitude: number) => {
    mapRef.current?.setView([latitude, longitude], 17);
  };

  useEffect(() => {
    const leaflet = window.L;
    if (!mapElement.current || !leaflet || mapRef.current) return;
    const firstPoint = value.points[0];
    const initial: [number, number] =
      value.shape === 'POLYGON' && firstPoint
        ? [firstPoint.latitude, firstPoint.longitude]
        : value.latitude !== null && value.longitude !== null
          ? [value.latitude, value.longitude]
          : [20.5937, 78.9629];
    const map = leaflet.map(mapElement.current).setView(initial, 17);
    leaflet.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
    mapRef.current = map;
    map.on('click', (event) => {
      const current = valueRef.current;
      if (current.shape === 'POLYGON') {
        if (current.points.length >= 4) {
          setMessage('All four boundary points are selected. Reset to choose them again.');
          return;
        }
        onChangeRef.current({
          ...current,
          points: [...current.points, { latitude: event.latlng.lat, longitude: event.latlng.lng }],
        });
        setMessage(`Boundary point ${current.points.length + 1} of 4 selected.`);
        return;
      }
      onChangeRef.current({
        ...current,
        latitude: event.latlng.lat,
        longitude: event.latlng.lng,
      });
    });
  }, []);

  useEffect(() => {
    const leaflet = window.L;
    if (!leaflet || !mapRef.current) return;
    const map = mapRef.current;

    markerRef.current?.remove();
    markerRef.current = null;
    pointMarkersRef.current.forEach((marker) => marker.remove());
    pointMarkersRef.current = [];
    circleRef.current?.remove();
    circleRef.current = null;
    polygonRef.current?.remove();
    polygonRef.current = null;

    if (value.shape === 'CIRCLE') {
      if (value.latitude === null || value.longitude === null) return;
      const position: [number, number] = [value.latitude, value.longitude];
      markerRef.current = leaflet.marker(position, { draggable: true }).addTo(map);
      markerRef.current.dragging?.enable();
      markerRef.current.on('dragend', (event) => {
        const dragged = event.target.getLatLng();
        selectLocation(dragged.lat, dragged.lng);
      });
      circleRef.current = leaflet.circle(position, {
        radius: value.radius,
        color: '#2563eb',
        fillColor: '#3b82f6',
        fillOpacity: 0.15,
      }).addTo(map);
      map.setView(position, 17);
      return;
    }

    const coordinates = value.points.map(
      ({ latitude, longitude }): [number, number] => [latitude, longitude]
    );
    pointMarkersRef.current = coordinates.map((coordinate) => leaflet.marker(coordinate).addTo(map));
    if (coordinates.length >= 3) {
      polygonRef.current = leaflet.polygon(coordinates, {
        color: '#2563eb',
        fillColor: '#3b82f6',
        fillOpacity: 0.2,
      }).addTo(map);
    }
    if (coordinates.length > 0) map.setView(coordinates[0], 17);
  }, [value.shape, value.latitude, value.longitude, value.radius, value.points]);

  useEffect(() => {
    return () => {
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, []);

  const useCurrentLocation = () => {
    if (!navigator.geolocation) {
      setMessage('Browser geolocation is unavailable.');
      return;
    }
    setMessage('Getting your current location...');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (value.shape === 'POLYGON') {
          centerMap(position.coords.latitude, position.coords.longitude);
          setMessage('Map centered on your current location. Click four corners to set the boundary.');
        } else {
          selectLocation(position.coords.latitude, position.coords.longitude);
          setMessage('Current location selected.');
        }
      },
      (error) => {
        setMessage(error.code === error.PERMISSION_DENIED
          ? 'Location permission denied. Enable location access in browser settings.'
          : 'Unable to detect your current location.');
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }
    );
  };

  const searchLocation = async () => {
    if (!search.trim()) return;
    setMessage('Searching...');
    try {
      const response = await fetch(
        `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=${encodeURIComponent(search.trim())}`,
        { headers: { Accept: 'application/json' } }
      );
      const results = await response.json() as Array<{ lat: string; lon: string; display_name: string }>;
      if (!results.length) {
        setMessage('No matching location found.');
        return;
      }
      const latitude = Number(results[0].lat);
      const longitude = Number(results[0].lon);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
        setMessage('The location search returned invalid coordinates.');
        return;
      }
      if (value.shape === 'POLYGON') {
        centerMap(latitude, longitude);
        setMessage(`${results[0].display_name}. Click four corners to set the boundary.`);
      } else {
        selectLocation(latitude, longitude);
        setMessage(results[0].display_name);
      }
    } catch {
      setMessage('Location search is unavailable. Try the map or current location.');
    }
  };

  const reset = () => {
    onChange({
      ...value,
      latitude: null,
      longitude: null,
      points: [],
    });
    setMessage(value.shape === 'POLYGON' ? 'Boundary points cleared.' : 'Location cleared.');
  };

  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              void searchLocation();
            }
          }}
          placeholder="Search college or classroom"
        />
        <Button type="button" variant="outline" onClick={() => void searchLocation()}>
          <Search className="h-4 w-4" /> Search
        </Button>
        <Button type="button" variant="outline" onClick={useCurrentLocation}>
          <LocateFixed className="h-4 w-4" /> Current location
        </Button>
      </div>
      <div ref={mapElement} className="h-72 w-full rounded-xl border border-border sm:h-80" />
      {value.shape === 'POLYGON' ? (
        <div className="space-y-1 text-sm text-muted-foreground" aria-live="polite">
          <p>Select four corners on the map in order; the maximum distance between any two corners is 100 metres. Points selected: {value.points.length}/4.</p>
          {value.points.map((point, index) => (
            <p key={`${point.latitude},${point.longitude}`}>
              Point {index + 1}: {point.latitude.toFixed(6)}, {point.longitude.toFixed(6)}
            </p>
          ))}
        </div>
      ) : (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <MapPin className="h-4 w-4" />
          {value.latitude !== null && value.longitude !== null
            ? `Selected: ${value.latitude.toFixed(6)}, ${value.longitude.toFixed(6)}`
            : 'No location selected'}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={reset}>
          <RotateCcw className="h-4 w-4" /> Reset
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={value.shape === 'POLYGON'
            ? value.points.length !== 4
            : value.latitude === null || value.longitude === null}
          onClick={() => setMessage('Geofence boundary selected in the class form.')}
        >
          <MapPin className="h-4 w-4" /> Save Boundary
        </Button>
      </div>
      {message && <p role="status" className="text-xs text-muted-foreground">{message}</p>}
    </div>
  );
}
