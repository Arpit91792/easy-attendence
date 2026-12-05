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
}

interface LeafletCircle {
  setLatLng(value: [number, number]): void;
  setRadius(value: number): void;
  addTo(map: LeafletMap): LeafletCircle;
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
}

declare global {
  interface Window {
    L?: LeafletApi;
  }
}

export interface GeofenceValue {
  latitude: number | null;
  longitude: number | null;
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
  const circleRef = useRef<LeafletCircle | null>(null);
  const [search, setSearch] = useState('');
  const [message, setMessage] = useState('');

  const selectLocation = (latitude: number, longitude: number) => {
    onChange({ ...value, latitude, longitude });
  };

  useEffect(() => {
    if (!mapElement.current || !window.L || mapRef.current) return;
    const initial: [number, number] =
      value.latitude !== null && value.longitude !== null
        ? [value.latitude, value.longitude]
        : [20.5937, 78.9629];
    const map = window.L.map(mapElement.current).setView(initial, value.latitude === null ? 5 : 17);
    window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
    mapRef.current = map;
    map.on('click', (event) => selectLocation(event.latlng.lat, event.latlng.lng));
  }, []);

  useEffect(() => {
    if (!window.L || !mapRef.current) return;
    if (value.latitude === null || value.longitude === null) {
      markerRef.current?.remove();
      circleRef.current?.remove();
      markerRef.current = null;
      circleRef.current = null;
      return;
    }
    const position: [number, number] = [value.latitude, value.longitude];
    if (!markerRef.current) {
      markerRef.current = window.L.marker(position, { draggable: true }).addTo(mapRef.current);
      markerRef.current.dragging?.enable();
      const marker = markerRef.current;
      marker.on('dragend', (event) => {
        const dragged = event.target as unknown as { getLatLng(): { lat: number; lng: number } };
        selectLocation(dragged.getLatLng().lat, dragged.getLatLng().lng);
      });
    }
    markerRef.current.setLatLng(position);
    if (!circleRef.current) {
      circleRef.current = window.L.circle(position, {
        radius: value.radius,
        color: '#2563eb',
        fillColor: '#3b82f6',
        fillOpacity: 0.15,
      }).addTo(mapRef.current);
    } else {
      circleRef.current.setLatLng(position);
      circleRef.current.setRadius(value.radius);
    }
    mapRef.current.setView(position, 17);
  }, [value.latitude, value.longitude, value.radius]);

  useEffect(() => {
    return () => {
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!markerRef.current) return;
  }, [value]);

  const useCurrentLocation = () => {
    if (!navigator.geolocation) {
      setMessage('Browser geolocation is unavailable.');
      return;
    }
    setMessage('Getting your current location...');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        selectLocation(position.coords.latitude, position.coords.longitude);
        setMessage('Current location selected.');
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
      selectLocation(Number(results[0].lat), Number(results[0].lon));
      setMessage(results[0].display_name);
    } catch {
      setMessage('Location search is unavailable. Try the map or current location.');
    }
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
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <div className="flex items-center gap-2 text-muted-foreground">
          <MapPin className="h-4 w-4" />
          {value.latitude !== null && value.longitude !== null
            ? `Selected: ${value.latitude.toFixed(6)}, ${value.longitude.toFixed(6)}`
            : 'No location selected'}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => onChange({ latitude: null, longitude: null, radius: 50 })}
        >
          <RotateCcw className="h-4 w-4" /> Reset
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={value.latitude === null || value.longitude === null}
          onClick={() => setMessage('Location saved in the class form.')}
        >
          <MapPin className="h-4 w-4" /> Save Location
        </Button>
      </div>
      {message && <p role="status" className="text-xs text-muted-foreground">{message}</p>}
    </div>
  );
}
