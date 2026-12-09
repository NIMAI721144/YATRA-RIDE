import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import type { VehicleType } from '../types';

export interface MapMarkerItem {
  id: string;
  lat: number;
  lng: number;
  title: string;
  subtitle?: string;
  kind: 'pickup' | 'drop' | 'driver' | 'mohila' | 'demand' | 'sos' | 'police';
  vehicleType?: VehicleType;
  pulsing?: boolean;
}

interface YatraMapProps {
  center?: { lat: number; lng: number };
  zoom?: number;
  forceCenter?: boolean;
  pickup?: { lat: number; lng: number; label?: string } | null;
  drop?: { lat: number; lng: number; label?: string } | null;
  driverPos?: { lat: number; lng: number; label?: string; isMohila?: boolean } | null;
  trailPoints?: Array<{ lat: number; lng: number }>;
  markers?: MapMarkerItem[];
  onMapClick?: (lat: number, lng: number) => void;
  onRouteComputed?: (info: { distanceKm: number; durationMin: number }) => void;
  heightClass?: string;
}

function RouteLayer({
  pickup,
  drop,
  onRouteComputed,
}: {
  pickup?: { lat: number; lng: number } | null;
  drop?: { lat: number; lng: number } | null;
  onRouteComputed?: (info: { distanceKm: number; durationMin: number }) => void;
}) {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const polylinesRef = useRef<google.maps.Polyline[]>([]);

  useEffect(() => {
    if (!map || !pickup || !drop) {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      return;
    }

    let cancelled = false;
    polylinesRef.current.forEach((p) => p.setMap(null));
    polylinesRef.current = [];

    const drawFallbackLine = () => {
      if (cancelled) return;
      const fallbackPoly = new google.maps.Polyline({
        path: [
          { lat: pickup.lat, lng: pickup.lng },
          { lat: drop.lat, lng: drop.lng },
        ],
        geodesic: true,
        strokeColor: '#0F2A5F',
        strokeOpacity: 0.85,
        strokeWeight: 5,
        map,
      });
      polylinesRef.current = [fallbackPoly];
      const bounds = new google.maps.LatLngBounds();
      bounds.extend(pickup);
      bounds.extend(drop);
      map.fitBounds(bounds, 56);
    };

    if (!routesLib) {
      drawFallbackLine();
      return;
    }

    const request = {
      origin: { lat: pickup.lat, lng: pickup.lng },
      destination: { lat: drop.lat, lng: drop.lng },
      travelMode: 'DRIVING',
      fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
    };

    const RouteClass = routesLib.Route as unknown as {
      computeRoutes: (req: typeof request) => Promise<{
        routes?: Array<{
          distanceMeters?: number;
          durationMillis?: number;
          viewport?: google.maps.LatLngBoundsLiteral | google.maps.LatLngBounds;
          createPolylines?: () => google.maps.Polyline[];
        }>;
      }>;
    };

    if (typeof RouteClass?.computeRoutes !== 'function') {
      drawFallbackLine();
      return;
    }

    RouteClass.computeRoutes(request)
      .then((res) => {
        if (cancelled) return;
        const primaryRoute = res.routes?.[0];
        if (!primaryRoute) {
          drawFallbackLine();
          return;
        }

        if (typeof primaryRoute.createPolylines === 'function') {
          const lines = primaryRoute.createPolylines();
          lines.forEach((polyline) => {
            polyline.setOptions({
              strokeColor: '#0F2A5F',
              strokeOpacity: 0.92,
              strokeWeight: 5,
            });
            polyline.setMap(map);
          });
          polylinesRef.current = lines;
        } else {
          drawFallbackLine();
        }

        if (primaryRoute.viewport) {
          map.fitBounds(primaryRoute.viewport, 56);
        }

        if (onRouteComputed && primaryRoute.distanceMeters && primaryRoute.durationMillis) {
          onRouteComputed({
            distanceKm: Math.max(1.2, Math.round((primaryRoute.distanceMeters / 1000) * 10) / 10),
            durationMin: Math.max(5, Math.round(primaryRoute.durationMillis / 60000)),
          });
        }
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('QUOTA') || msg.includes('429')) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        drawFallbackLine();
      });

    return () => {
      cancelled = true;
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, [map, routesLib, pickup?.lat, pickup?.lng, drop?.lat, drop?.lng, onRouteComputed]);

  return null;
}

function SosTrailLayer({
  trailPoints,
}: {
  trailPoints?: Array<{ lat: number; lng: number }>;
}) {
  const map = useMap();
  const polyRef = useRef<google.maps.Polyline | null>(null);

  useEffect(() => {
    if (polyRef.current) {
      polyRef.current.setMap(null);
      polyRef.current = null;
    }
    if (!map || !trailPoints || trailPoints.length < 2) return;

    const poly = new google.maps.Polyline({
      path: trailPoints.map((pt) => ({ lat: pt.lat, lng: pt.lng })),
      geodesic: true,
      strokeColor: '#DC2626',
      strokeOpacity: 0.9,
      strokeWeight: 4,
      map,
    });
    polyRef.current = poly;

    return () => {
      poly.setMap(null);
      if (polyRef.current === poly) {
        polyRef.current = null;
      }
    };
  }, [map, trailPoints]);

  return null;
}

function CameraSync({
  center,
  zoom,
  hasRoute,
  forceCenter,
}: {
  center?: { lat: number; lng: number };
  zoom?: number;
  hasRoute: boolean;
  forceCenter?: boolean;
}) {
  const map = useMap();
  useEffect(() => {
    if (!map || !center || (hasRoute && !forceCenter)) return;
    map.panTo(center);
    if (typeof zoom === 'number') {
      map.setZoom(zoom);
    }
  }, [map, center?.lat, center?.lng, zoom, hasRoute, forceCenter]);
  return null;
}

function vehicleTag(vehicleType?: VehicleType): string {
  if (vehicleType === 'toto') return 'TOTO';
  if (vehicleType === 'car') return 'CAR';
  if (vehicleType === 'parcel') return 'PARCEL';
  return 'BIKE';
}

export function YatraMap({
  center = { lat: 22.5726, lng: 88.3639 },
  zoom = 12,
  forceCenter = false,
  pickup,
  drop,
  driverPos,
  trailPoints,
  markers = [],
  onMapClick,
  onRouteComputed,
  heightClass = 'h-[420px] lg:h-[620px]',
}: YatraMapProps) {
  const [selectedMarker, setSelectedMarker] = useState<MapMarkerItem | null>(null);

  const handleClick = useCallback(
    (ev: { detail: { latLng?: { lat: number; lng: number } | null } }) => {
      if (onMapClick && ev.detail.latLng) {
        onMapClick(ev.detail.latLng.lat, ev.detail.latLng.lng);
      }
    },
    [onMapClick]
  );

  return (
    <div className={`relative w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100 ${heightClass}`}>
      <GoogleMap
        mapId="DEMO_MAP_ID"
        defaultCenter={center}
        defaultZoom={zoom}
        gestureHandling="greedy"
        disableDefaultUI={false}
        streetViewControl={false}
        mapTypeControl={false}
        internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
        onClick={handleClick}
        style={{ width: '100%', height: '100%' }}
      >
        <CameraSync center={center} zoom={zoom} hasRoute={Boolean(pickup && drop)} forceCenter={forceCenter} />
        <RouteLayer pickup={pickup} drop={drop} onRouteComputed={onRouteComputed} />
        <SosTrailLayer trailPoints={trailPoints} />

        {pickup && (
          <AdvancedMarker position={{ lat: pickup.lat, lng: pickup.lng }} title={pickup.label || 'Pickup'}>
            <Pin background="#0F2A5F" borderColor="#091B3E" glyphColor="#F59E0B" scale={1.15}>
              P
            </Pin>
          </AdvancedMarker>
        )}

        {drop && (
          <AdvancedMarker position={{ lat: drop.lat, lng: drop.lng }} title={drop.label || 'Drop'}>
            <Pin background="#EA580C" borderColor="#9A3412" glyphColor="#FFFFFF" scale={1.15}>
              D
            </Pin>
          </AdvancedMarker>
        )}

        {driverPos && (
          <AdvancedMarker position={{ lat: driverPos.lat, lng: driverPos.lng }} title={driverPos.label || 'Captain'}>
            <div className="flex items-center gap-1 rounded-md border border-amber-400 bg-[#0F2A5F] px-2 py-1 text-[11px] font-semibold text-white shadow-md">
              <span>{driverPos.isMohila ? 'MOHILA' : 'CAPTAIN'}</span>
            </div>
          </AdvancedMarker>
        )}

        {markers.map((item) => (
          <AdvancedMarker
            key={item.id}
            position={{ lat: item.lat, lng: item.lng }}
            title={item.title}
            zIndex={item.kind === 'sos' ? 1000 : item.kind === 'police' ? 950 : undefined}
            onClick={() => setSelectedMarker(item)}
          >
            {item.kind === 'sos' ? (
              <div className="relative flex flex-col items-center">
                {item.pulsing !== false && (
                  <span className="absolute -inset-2 animate-ping rounded-full bg-red-500/45" />
                )}
                <div className="relative flex items-center gap-1.5 rounded-md border-2 border-white bg-red-600 px-2.5 py-1 text-[11px] font-extrabold text-white shadow-lg">
                  <span className="h-2 w-2 rounded-full bg-white" />
                  <span>SOS · {item.title}</span>
                </div>
              </div>
            ) : item.kind === 'police' ? (
              <div className="relative flex items-center gap-1.5 rounded-md border-2 border-white bg-[#0F2A5F] px-2.5 py-1 text-[11px] font-extrabold text-amber-300 shadow-lg">
                <span className="h-2 w-2 rounded-full bg-blue-400" />
                <span>POLICE · {item.title}</span>
              </div>
            ) : item.kind === 'demand' ? (
              <div className="rounded-md border border-amber-500 bg-amber-500 px-2 py-1 text-[11px] font-bold text-slate-950 shadow-sm">
                {item.title}
              </div>
            ) : (
              <div
                className={`rounded-md border px-2 py-0.5 text-[10px] font-bold shadow-sm ${
                  item.kind === 'mohila'
                    ? 'border-rose-300 bg-rose-600 text-white'
                    : 'border-slate-700 bg-[#0F2A5F] text-amber-300'
                }`}
              >
                {vehicleTag(item.vehicleType)}
              </div>
            )}
          </AdvancedMarker>
        ))}

        {selectedMarker && (
          <InfoWindow
            position={{ lat: selectedMarker.lat, lng: selectedMarker.lng }}
            onCloseClick={() => setSelectedMarker(null)}
          >
            <div className="min-w-[160px] p-1 text-slate-900">
              <p className="text-xs font-bold">{selectedMarker.title}</p>
              {selectedMarker.subtitle && (
                <p className="mt-0.5 text-[11px] text-slate-600">{selectedMarker.subtitle}</p>
              )}
            </div>
          </InfoWindow>
        )}
      </GoogleMap>
    </div>
  );
}
