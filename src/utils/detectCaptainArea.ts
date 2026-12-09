import { findNearestIndiaArea } from '../data/indiaLocations';
import type { AppLang } from '../types';

export type LocationDetectFailureReason = 'denied' | 'timeout' | 'unavailable' | 'unsupported';

export interface DetectedCaptainArea {
  lat: number;
  lng: number;
  areaName: string;
  city: string;
  state: string;
  accuracyMeters?: number;
  usedFallback?: boolean;
}

export type LiveLocationResult =
  | {
      ok: true;
      lat: number;
      lng: number;
      areaName: string;
      city: string;
      state: string;
      accuracyMeters?: number;
      speedKmh?: number;
      heading?: number;
      source: 'gps' | 'network' | 'ip';
    }
  | {
      ok: false;
      reason: LocationDetectFailureReason;
    };

export async function reverseGeocodeCoords(
  lat: number,
  lng: number,
  lang: AppLang = 'en'
): Promise<{ areaName: string; city: string; state: string }> {
  const nearest = findNearestIndiaArea(lat, lng);

  try {
    const res = await fetch(
      `/api/location/reverse-geocode?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}&lang=${lang}`
    );
    if (res.ok) {
      const data = (await res.json()) as {
        areaName?: string;
        city?: string;
        state?: string;
        quotaExceeded?: boolean;
      };
      if (data.quotaExceeded && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      if (data.areaName) {
        return {
          areaName: data.areaName,
          city: data.city || nearest.city,
          state: data.state || nearest.state,
        };
      }
    }
  } catch {
    // Fall back cleanly to nearest Indian hub dataset
  }

  return {
    areaName: nearest.areaName,
    city: nearest.city,
    state: nearest.state,
  };
}

async function detectIpLocationFallback(lang: AppLang): Promise<LiveLocationResult> {
  try {
    const res = await fetch(`/api/location/ip-detect?lang=${lang}`);
    if (res.ok) {
      const data = (await res.json()) as {
        ok?: boolean;
        lat?: number;
        lng?: number;
        areaName?: string;
        city?: string;
        state?: string;
        quotaExceeded?: boolean;
      };
      if (data.quotaExceeded && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      if (data.ok && Number.isFinite(data.lat) && Number.isFinite(data.lng) && data.areaName) {
        return {
          ok: true,
          lat: Number(data.lat),
          lng: Number(data.lng),
          areaName: data.areaName,
          city: data.city || '',
          state: data.state || '',
          source: 'ip',
        };
      }
    }
  } catch {
    // Try direct client IP lookup if proxy/local server could not inspect public IP
  }

  // Fallback for local/NAT setups where server sees 127.0.0.1: resolve client's public IP via ipwho.is
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const ipRes = await fetch('https://ipwho.is/', { signal: controller.signal });
    clearTimeout(timer);
    if (ipRes.ok) {
      const data = (await ipRes.json()) as {
        success?: boolean;
        country_code?: string;
        region?: string;
        city?: string;
        latitude?: number;
        longitude?: number;
      };
      const lat = Number(data.latitude);
      const lng = Number(data.longitude);
      if (
        data.success &&
        data.country_code === 'IN' &&
        Number.isFinite(lat) &&
        Number.isFinite(lng) &&
        lat >= 6 &&
        lat <= 38 &&
        lng >= 68 &&
        lng <= 98
      ) {
        const geo = await reverseGeocodeCoords(lat, lng, lang);
        const areaName =
          data.city && data.region && !geo.areaName.toLowerCase().includes(data.city.toLowerCase())
            ? `${data.city}, ${data.region}`
            : geo.areaName;
        return {
          ok: true,
          lat,
          lng,
          areaName: areaName.slice(0, 60),
          city: data.city || geo.city,
          state: data.region || geo.state,
          source: 'ip',
        };
      }
    }
  } catch {
    // Ignore client IP lookup failure
  }

  return { ok: false, reason: 'unavailable' };
}

async function isGeolocationPermissionDenied(): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || !navigator.permissions?.query) return false;
    const status = await navigator.permissions.query({ name: 'geolocation' as PermissionName });
    return status.state === 'denied';
  } catch {
    return false;
  }
}

function requestSinglePosition(options: PositionOptions): Promise<
  | {
      ok: true;
      lat: number;
      lng: number;
      accuracyMeters?: number;
      speedKmh?: number;
      heading?: number;
    }
  | { ok: false; reason: LocationDetectFailureReason }
> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      resolve({ ok: false, reason: 'unsupported' });
      return;
    }

    let settled = false;
    const hardTimeoutMs = (options.timeout ?? 3500) + 400;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve({ ok: false, reason: 'timeout' });
      }
    }, hardTimeoutMs);

    try {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve({
            ok: true,
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracyMeters: Number.isFinite(pos.coords.accuracy)
              ? Math.round(pos.coords.accuracy)
              : undefined,
            speedKmh:
              typeof pos.coords.speed === 'number' && pos.coords.speed >= 0
                ? Math.round(pos.coords.speed * 3.6 * 10) / 10
                : undefined,
            heading:
              typeof pos.coords.heading === 'number' && pos.coords.heading >= 0
                ? Math.round(pos.coords.heading)
                : undefined,
          });
        },
        (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (err.code === 1) {
            resolve({ ok: false, reason: 'denied' });
          } else if (err.code === 3) {
            resolve({ ok: false, reason: 'timeout' });
          } else {
            resolve({ ok: false, reason: 'unavailable' });
          }
        },
        options
      );
    } catch {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ ok: false, reason: 'unavailable' });
      }
    }
  });
}

/**
 * 3-stage smart location detector:
 * 1) High-accuracy GPS lock for mobile/GPS devices.
 * 2) Low-accuracy Wi-Fi/network browser geolocation for desktops/indoors.
 * 3) IP geolocation fallback (India) if browser geolocation is denied/blocked in iframe.
 */
export async function detectLiveLocation(opts?: {
  lang?: AppLang;
  highAccuracyTimeoutMs?: number;
  allowIpFallback?: boolean;
}): Promise<LiveLocationResult> {
  const lang = opts?.lang ?? 'en';
  const allowIpFallback = opts?.allowIpFallback ?? true;

  if (typeof navigator !== 'undefined' && navigator.geolocation) {
    const preDenied = await isGeolocationPermissionDenied();
    if (preDenied) {
      if (allowIpFallback) {
        const ipRes = await detectIpLocationFallback(lang);
        if (ipRes.ok) return ipRes;
      }
      return { ok: false, reason: 'denied' };
    }

    const stage1Timeout = opts?.highAccuracyTimeoutMs ?? 3500;
    const stage1 = await requestSinglePosition({
      enableHighAccuracy: true,
      timeout: stage1Timeout,
      maximumAge: 45000,
    });

    if (stage1.ok) {
      const geo = await reverseGeocodeCoords(stage1.lat, stage1.lng, lang);
      return {
        ok: true,
        lat: stage1.lat,
        lng: stage1.lng,
        areaName: geo.areaName,
        city: geo.city,
        state: geo.state,
        accuracyMeters: stage1.accuracyMeters,
        speedKmh: stage1.speedKmh,
        heading: stage1.heading,
        source: 'gps',
      };
    }

    if (stage1.reason !== 'denied') {
      const stage2 = await requestSinglePosition({
        enableHighAccuracy: false,
        timeout: 3000,
        maximumAge: 300000,
      });

      if (stage2.ok) {
        const geo = await reverseGeocodeCoords(stage2.lat, stage2.lng, lang);
        return {
          ok: true,
          lat: stage2.lat,
          lng: stage2.lng,
          areaName: geo.areaName,
          city: geo.city,
          state: geo.state,
          accuracyMeters: stage2.accuracyMeters,
          speedKmh: stage2.speedKmh,
          heading: stage2.heading,
          source: 'network',
        };
      }

      if (allowIpFallback) {
        const ipRes = await detectIpLocationFallback(lang);
        if (ipRes.ok) return ipRes;
      }
      return { ok: false, reason: stage2.reason };
    }

    if (allowIpFallback) {
      const ipRes = await detectIpLocationFallback(lang);
      if (ipRes.ok) return ipRes;
    }
    return { ok: false, reason: 'denied' };
  }

  if (allowIpFallback) {
    const ipRes = await detectIpLocationFallback(lang);
    if (ipRes.ok) return ipRes;
  }

  return { ok: false, reason: 'unsupported' };
}

export async function detectCaptainArea(
  fallbackCoords?: { lat: number; lng: number },
  lang: AppLang = 'en'
): Promise<DetectedCaptainArea | null> {
  const live = await detectLiveLocation({ lang });
  if (live.ok) {
    return {
      lat: live.lat,
      lng: live.lng,
      areaName: live.areaName,
      city: live.city,
      state: live.state,
      accuracyMeters: live.accuracyMeters,
      usedFallback: false,
    };
  }

  if (fallbackCoords) {
    const geo = await reverseGeocodeCoords(fallbackCoords.lat, fallbackCoords.lng, lang);
    return {
      lat: fallbackCoords.lat,
      lng: fallbackCoords.lng,
      areaName: geo.areaName,
      city: geo.city,
      state: geo.state,
      usedFallback: true,
    };
  }

  return null;
}
