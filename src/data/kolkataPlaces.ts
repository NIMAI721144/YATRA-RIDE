import type { FareConfig, LatLng, VehicleType } from '../types';
import { INDIA_LOCATIONS } from './indiaLocations';

export const KOLKATA_LANDMARKS: LatLng[] = INDIA_LOCATIONS;
export { INDIA_LOCATIONS };

export function computeHaversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  const km = 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  return Math.max(1.2, Math.round(km * 10) / 10);
}

export function calculateFare(
  vehicleType: VehicleType,
  distanceKm: number,
  fares: FareConfig
): { fare: number; driverPayout: number } {
  let base = fares.bikeBase;
  let perKm = fares.bikePerKm;
  if (vehicleType === 'toto') {
    base = fares.totoBase;
    perKm = fares.totoPerKm;
  } else if (vehicleType === 'car') {
    base = fares.carBase;
    perKm = fares.carPerKm;
  } else if (vehicleType === 'parcel') {
    base = fares.parcelBase;
    perKm = fares.parcelPerKm;
  }
  const fare = Math.max(25, Math.round(base + distanceKm * perKm));
  const driverPayout = Math.round(fare * 0.85);
  return { fare, driverPayout };
}

export function estimateDurationMin(distanceKm: number, vehicleType: VehicleType): number {
  const speedKmPerHr = vehicleType === 'bike' ? 24 : vehicleType === 'parcel' ? 23 : vehicleType === 'toto' ? 16 : 20;
  return Math.max(6, Math.round((distanceKm / speedKmPerHr) * 60));
}

export function findNearestIndiaArea(lat: number, lng: number): string {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  let bestLabel = 'India Fleet Zone';
  let bestDist = Number.POSITIVE_INFINITY;

  for (const loc of INDIA_LOCATIONS) {
    const dLat = toRad(loc.lat - lat);
    const dLng = toRad(loc.lng - lng);
    const sinLat = Math.sin(dLat / 2);
    const sinLng = Math.sin(dLng / 2);
    const h = sinLat * sinLat + Math.cos(toRad(lat)) * Math.cos(toRad(loc.lat)) * sinLng * sinLng;
    const km = 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
    if (km < bestDist) {
      bestDist = km;
      const landmarkShort = loc.label.split(',')[0].trim();
      bestLabel = km <= 12 ? `${landmarkShort}, ${loc.city}` : `${loc.city}, ${loc.state}`;
    }
  }

  return bestLabel;
}
