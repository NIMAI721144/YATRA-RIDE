import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { findNearestIndiaArea, INDIA_LOCATIONS } from './src/data/indiaLocations.ts';
import { getOrCreateUser, getUserRidesByUid, upsertFareSettings, upsertRideRecord } from './src/db/users.ts';
import { adminAuth, FIREBASE_PROJECT_ID } from './src/lib/firebase-admin.ts';
import { requireFirebaseAuth, type FirebaseAuthRequest } from './src/middleware/auth.ts';
import type {
  AdminDriverLookupResult,
  AdminNotification,
  AdminPerformanceAnalytics,
  AdminPortalState,
  BroadcastMessage,
  ChatMessage,
  ComplaintCategory,
  ComplaintItem,
  DailyFeePaymentRecord,
  DemandZone,
  DriverEarningsAnalytics,
  DriverPaymentRecord,
  DriverPortalState,
  DriverProfile,
  EarningsSeriesPoint,
  FareConfig,
  LatLng,
  ManualDailyFeeRequest,
  ParcelCategory,
  PaymentMethod,
  PeakHourSlot,
  PoliceDispatchRecord,
  PoliceStationInfo,
  PortalRole,
  RideRecord,
  SosAlert,
  UserPortalState,
  UserProfile,
  UserSupportThread,
  VehicleType,
  WhatsAppConnectionStatus,
  WhatsAppMessageRecord,
  WhatsAppTrackedContact,
} from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const SSE_TICKET_TTL_MS = 45 * 1000;

function isSqlConfigured(): boolean {
  return Boolean(
    process.env.SQL_HOST &&
      process.env.SQL_USER &&
      process.env.SQL_PASSWORD &&
      process.env.SQL_DB_NAME
  );
}

interface SessionRecord {
  token: string;
  role: PortalRole;
  subjectId: string;
  name: string;
  createdAt: number;
}

interface PendingOtp {
  code: string;
  expiresAt: number;
  attemptsLeft: number;
  channel: 'whatsapp' | 'email';
  targetEmail?: string;
  createdAt: number;
}

interface AdminCredentialHash {
  email: string;
  salt: string;
  hashHex: string;
}

interface SseClientIdentity {
  role: PortalRole;
  subjectId: string;
}

interface SseTicketRecord {
  role: PortalRole;
  subjectId: string;
  token: string;
  expiresAt: number;
}

const sessions = new Map<string, SessionRecord>();
const otpStore = new Map<string, PendingOtp>();
const otpRateWindow = new Map<string, number[]>();
const adminAuthRateWindow = new Map<string, number[]>();
const sseClients = new Map<Response, SseClientIdentity>();
const sseTickets = new Map<string, SseTicketRecord>();
let claimedAdminCredential: AdminCredentialHash | null = null;

function hashPasscode(passcode: string, salt: string): string {
  return crypto.scryptSync(passcode, salt, 64).toString('hex');
}

function verifySecretString(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function createSessionToken(role: PortalRole, subjectId: string, name: string): string {
  const raw = crypto.randomBytes(24).toString('hex');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`${role}:${subjectId}:${raw}`)
    .digest('hex')
    .slice(0, 16);
  const token = `${raw}.${sig}`;
  sessions.set(token, { token, role, subjectId, name, createdAt: Date.now() });
  return token;
}

function getAuthSession(req: Request): SessionRecord | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const record = sessions.get(token);
  if (!record) return null;
  if (Date.now() - record.createdAt > SESSION_TTL_MS) {
    sessions.delete(token);
    return null;
  }
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`${record.role}:${record.subjectId}:${parts[0]}`)
    .digest('hex')
    .slice(0, 16);
  if (!verifySecretString(parts[1], expectedSig)) {
    return null;
  }
  return record;
}

function createSseTicket(session: SessionRecord): string {
  const now = Date.now();
  for (const [k, v] of sseTickets.entries()) {
    if (v.expiresAt < now) sseTickets.delete(k);
  }
  const ticket = crypto.randomBytes(24).toString('hex');
  sseTickets.set(ticket, {
    role: session.role,
    subjectId: session.subjectId,
    token: session.token,
    expiresAt: now + SSE_TICKET_TTL_MS,
  });
  return ticket;
}

function consumeSseTicket(ticket: string): SseTicketRecord | null {
  const rec = sseTickets.get(ticket);
  if (!rec) return null;
  sseTickets.delete(ticket);
  if (rec.expiresAt < Date.now()) return null;
  const session = sessions.get(rec.token);
  if (!session || Date.now() - session.createdAt > SESSION_TTL_MS) return null;
  return rec;
}

function requireAnySession(allowedRoles?: PortalRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const existing = (req as Request & { session?: SessionRecord }).session ?? getAuthSession(req);
    if (!existing) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (allowedRoles && !allowedRoles.includes(existing.role)) {
      res.status(403).json({ error: 'Access denied for your account role.' });
      return;
    }
    (req as Request & { session?: SessionRecord }).session = existing;
    next();
  };
}

function requireRole(role: PortalRole) {
  return (req: Request, res: Response, next: NextFunction) => {
    const session = (req as Request & { session?: SessionRecord }).session ?? getAuthSession(req);
    if (!session) {
      res.status(401).json({ error: `Authentication required for ${role} portal.` });
      return;
    }
    if (session.role !== role) {
      res.status(403).json({ error: `Forbidden: ${role} portal permissions required.` });
      return;
    }
    (req as Request & { session?: SessionRecord }).session = session;
    next();
  };
}

function redactSosAlertForDriver(alert: SosAlert, distanceKm?: number): SosAlert {
  return {
    ...alert,
    phone: '',
    policeDispatch: alert.policeDispatch
      ? { ...alert.policeDispatch, sharedCustomerPhone: '' }
      : undefined,
    ...(distanceKm !== undefined ? { distanceKm } : {}),
  };
}

function redactSseDataForDriver(eventName: string, data: unknown): unknown {
  if (eventName === 'sos_location' && data && typeof data === 'object' && 'alert' in data) {
    const payload = data as { alert?: SosAlert };
    if (payload.alert) {
      return { ...payload, alert: redactSosAlertForDriver(payload.alert) };
    }
  }
  return data;
}

function broadcastEvent(eventName: string, data?: unknown) {
  const defaultPayload = `event: ${eventName}\ndata: ${JSON.stringify(data ?? { ts: Date.now() })}\n\n`;
  let driverPayload: string | null = null;
  for (const [client, clientIdentity] of sseClients.entries()) {
    if (eventName === 'admin_notification' && clientIdentity.role !== 'admin') {
      continue;
    }
    if (eventName === 'sos_location') {
      const alertObj = (data as { alert?: SosAlert } | undefined)?.alert;
      if (clientIdentity.role === 'user') {
        if (!alertObj || alertObj.triggeredBy !== 'user' || alertObj.userId !== clientIdentity.subjectId) {
          continue;
        }
      } else if (clientIdentity.role === 'driver') {
        if (!alertObj || alertObj.triggeredBy !== 'user') {
          continue;
        }
      } else if (clientIdentity.role !== 'admin') {
        continue;
      }
    }
    if (eventName === 'driver_location') {
      const locPayload = data as { driverId?: string } | undefined;
      if (clientIdentity.role === 'driver' && locPayload?.driverId !== clientIdentity.subjectId) {
        continue;
      }
    }

    const frame =
      clientIdentity.role === 'driver'
        ? (driverPayload ??= `event: ${eventName}\ndata: ${JSON.stringify(redactSseDataForDriver(eventName, data) ?? { ts: Date.now() })}\n\n`)
        : defaultPayload;
    try {
      client.write(frame);
    } catch {
      sseClients.delete(client);
    }
  }
}

function computeDistanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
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

// ---------- Seeded Operational Data (Howrah, Kolkata, Salt Lake) ----------

let fareConfig: FareConfig = {
  bikeBase: 7,
  bikePerKm: 12,
  totoBase: 12,
  totoPerKm: 15,
  carBase: 62,
  carPerKm: 18,
  parcelBase: 8,
  parcelPerKm: 13,
  noSurge: true,
};

const primaryUserAccount: UserProfile = {
  id: 'usr-kol-01',
  name: 'Ananya Sen',
  phone: '+91 98301 44512',
  email: 'ananya.sen@example.com',
  walletBalance: 250,
  homeLocation: { lat: 22.5646, lng: 88.3167, label: 'Shibpur Botanical Gate, Howrah' },
  officeLocation: { lat: 22.5797, lng: 88.4317, label: 'Salt Lake Sector V, Block EP' },
};

const usersList: UserProfile[] = [primaryUserAccount];

const primaryCaptainPhoto = '/src/assets/images/driver_avatar_captain_1795440863133.jpg';
const mohilaCaptainPhoto = '/src/assets/images/woman_driver_avatar_1795440863146.jpg';

const driversList: DriverProfile[] = [
  {
    id: 'drv-01',
    name: 'Rohan Das',
    phone: '+91 98312 77801',
    email: 'rohan.das@yatra.in',
    photo: primaryCaptainPhoto,
    vehicleType: 'bike',
    vehiclePlate: 'WB-12-Y-4821',
    gender: 'M',
    rating: 4.9,
    kycStatus: 'APPROVED',
    kycDocs: {
      aadhaar: 'XXXX-XXXX-4912',
      licence: 'WB12-2019004821',
      selfieUploaded: true,
      bankAccount: 'SBI •••• 6104',
      upiId: 'rohandas@okaxis',
      rcRequired: false,
      vehicleName: 'Hero Splendor+',
    },
    dailyFeePaid: true,
    accountStatus: 'ACTIVE',
    isOnline: true,
    currentPos: { lat: 22.5812, lng: 88.3489 },
    areaName: 'Howrah Maidan',
    earningsToday: 450,
    earningsWeek: 3200,
    earningsMonth: 12500,
    walletBalance: 1250,
    ridesCompletedToday: 7,
  },
  {
    id: 'drv-02',
    name: 'Priya Chatterjee',
    phone: '+91 98318 22019',
    email: 'priya.chatterjee@yatra.in',
    photo: mohilaCaptainPhoto,
    vehicleType: 'toto',
    vehiclePlate: 'WB-04-T-9104',
    gender: 'F',
    rating: 4.95,
    kycStatus: 'APPROVED',
    kycDocs: {
      aadhaar: 'XXXX-XXXX-8834',
      licence: 'WB04-2021009104',
      selfieUploaded: true,
      bankAccount: 'HDFC •••• 3920',
      upiId: 'priyacap@ybl',
      rcRequired: false,
      vehicleName: 'Bajaj Maxima E-Toto',
    },
    dailyFeePaid: true,
    accountStatus: 'ACTIVE',
    isOnline: true,
    currentPos: { lat: 22.5765, lng: 88.4262 },
    areaName: 'Salt Lake Sec V',
    earningsToday: 620,
    earningsWeek: 4100,
    earningsMonth: 15800,
    walletBalance: 1840,
    ridesCompletedToday: 9,
  },
  {
    id: 'drv-03',
    name: 'Subhajit Mondal',
    phone: '+91 98360 11234',
    email: 'subhajit.mondal@yatra.in',
    photo: primaryCaptainPhoto,
    vehicleType: 'car',
    vehiclePlate: 'WB-02-AL-7310',
    gender: 'M',
    rating: 4.82,
    kycStatus: 'APPROVED',
    kycDocs: {
      aadhaar: 'XXXX-XXXX-2219',
      licence: 'WB02-2018007310',
      selfieUploaded: true,
      bankAccount: 'ICICI •••• 8821',
      upiId: 'subhajit@oksbi',
      rcRequired: false,
      vehicleName: 'Maruti Suzuki Swift Dzire',
    },
    dailyFeePaid: true,
    accountStatus: 'ACTIVE',
    isOnline: true,
    currentPos: { lat: 22.5671, lng: 88.3588 },
    areaName: 'Esplanade',
    earningsToday: 980,
    earningsWeek: 6400,
    earningsMonth: 24200,
    walletBalance: 2400,
    ridesCompletedToday: 5,
  },
  {
    id: 'drv-04',
    name: 'Moumita Ghosh',
    phone: '+91 98741 55302',
    email: 'moumita.ghosh@yatra.in',
    photo: mohilaCaptainPhoto,
    vehicleType: 'bike',
    vehiclePlate: 'WB-06-S-3329',
    gender: 'F',
    rating: 4.92,
    kycStatus: 'APPROVED',
    kycDocs: {
      aadhaar: 'XXXX-XXXX-7701',
      licence: 'WB06-2022003329',
      selfieUploaded: true,
      bankAccount: 'AXIS •••• 1044',
      upiId: 'moumita@paytm',
      rcRequired: false,
      vehicleName: 'Honda Activa 6G',
    },
    dailyFeePaid: false,
    accountStatus: 'ACTIVE',
    isOnline: false,
    currentPos: { lat: 22.5666, lng: 88.3704 },
    areaName: 'Sealdah',
    earningsToday: 0,
    earningsWeek: 2150,
    earningsMonth: 9400,
    walletBalance: 760,
    ridesCompletedToday: 0,
  },
  ...[
    { id: 'drv-in-del', name: 'Vikram Singh', phone: '+91 98110 21409', plate: 'DL-01-Y-8821', vType: 'car' as VehicleType, gender: 'M' as const, lat: 28.6315, lng: 77.2167, area: 'Connaught Place, New Delhi' },
    { id: 'drv-in-mum', name: 'Sneha Kulkarni', phone: '+91 98201 77234', plate: 'MH-02-T-4491', vType: 'toto' as VehicleType, gender: 'F' as const, lat: 19.0760, lng: 72.8777, area: 'BKC, Mumbai' },
    { id: 'drv-in-blr', name: 'Karthik Rao', phone: '+91 98450 55108', plate: 'KA-01-Y-9910', vType: 'bike' as VehicleType, gender: 'M' as const, lat: 12.9716, lng: 77.5946, area: 'MG Road, Bengaluru' },
    { id: 'drv-in-hyd', name: 'Anitha Reddy', phone: '+91 98490 31822', plate: 'TS-09-S-7120', vType: 'car' as VehicleType, gender: 'F' as const, lat: 17.3850, lng: 78.4867, area: 'HITEC City, Hyderabad' },
    { id: 'drv-in-che', name: 'Murugan S.', phone: '+91 98401 66219', plate: 'TN-01-Y-3041', vType: 'bike' as VehicleType, gender: 'M' as const, lat: 13.0827, lng: 80.2707, area: 'Chennai Central, Chennai' },
    { id: 'drv-in-pun', name: 'Omkar Patil', phone: '+91 98220 48810', plate: 'MH-12-Y-5521', vType: 'parcel' as VehicleType, gender: 'M' as const, lat: 18.5204, lng: 73.8567, area: 'Shivajinagar, Pune' },
    { id: 'drv-in-ahm', name: 'Meera Patel', phone: '+91 98250 91204', plate: 'GJ-01-T-6219', vType: 'toto' as VehicleType, gender: 'F' as const, lat: 23.0225, lng: 72.5714, area: 'SG Highway, Ahmedabad' },
    { id: 'drv-in-jai', name: 'Raghavendra Rathore', phone: '+91 98290 34112', plate: 'RJ-14-Y-2280', vType: 'car' as VehicleType, gender: 'M' as const, lat: 26.9124, lng: 75.7873, area: 'MI Road, Jaipur' },
    { id: 'drv-in-lko', name: 'Aakash Verma', phone: '+91 98390 12904', plate: 'UP-32-Y-7712', vType: 'bike' as VehicleType, gender: 'M' as const, lat: 26.8467, lng: 80.9462, area: 'Hazratganj, Lucknow' },
    { id: 'drv-in-pat', name: 'Pooja Kumari', phone: '+91 94310 66201', plate: 'BR-01-T-1904', vType: 'toto' as VehicleType, gender: 'F' as const, lat: 25.6039, lng: 85.1376, area: 'Patna Junction, Patna' },
    { id: 'drv-in-bhb', name: 'Biswajit Mohanty', phone: '+91 94370 44120', plate: 'OD-02-Y-3391', vType: 'bike' as VehicleType, gender: 'M' as const, lat: 20.2668, lng: 85.8436, area: 'Master Canteen, Bhubaneswar' },
    { id: 'drv-in-guw', name: 'Himanta Gogoi', phone: '+91 94350 88214', plate: 'AS-01-Y-6122', vType: 'car' as VehicleType, gender: 'M' as const, lat: 26.1445, lng: 91.7362, area: 'Paltan Bazaar, Guwahati' },
    { id: 'drv-in-koc', name: 'Lakshmi Nair', phone: '+91 98470 51903', plate: 'KL-07-S-4410', vType: 'car' as VehicleType, gender: 'F' as const, lat: 9.9312, lng: 76.2673, area: 'MG Road, Kochi' },
    { id: 'drv-in-chd', name: 'Harpreet Gill', phone: '+91 98140 77321', plate: 'CH-01-Y-9042', vType: 'bike' as VehicleType, gender: 'M' as const, lat: 30.7333, lng: 76.7794, area: 'Sector 17, Chandigarh' },
  ].map((hub) => ({
    id: hub.id,
    name: hub.name,
    phone: hub.phone,
    email: `${hub.id}@yatra.in`,
    photo: hub.gender === 'F' ? mohilaCaptainPhoto : primaryCaptainPhoto,
    vehicleType: hub.vType,
    vehiclePlate: hub.plate,
    gender: hub.gender,
    rating: 4.88,
    kycStatus: 'APPROVED' as const,
    kycDocs: {
      aadhaar: 'XXXX-XXXX-5510',
      licence: `${hub.plate.slice(0, 5)}-2021001`,
      selfieUploaded: true,
      bankAccount: 'SBI •••• 7701',
      upiId: `${hub.id}@okaxis`,
      rcRequired: false as const,
      vehicleName:
        hub.vType === 'car'
          ? 'Maruti Dzire Cab'
          : hub.vType === 'toto'
            ? 'Mahindra Treo Toto'
            : hub.vType === 'parcel'
              ? 'TVS XL100 Express'
              : 'Bajaj Pulsar 125',
    },
    dailyFeePaid: true,
    accountStatus: 'ACTIVE' as const,
    isOnline: true,
    currentPos: { lat: hub.lat, lng: hub.lng },
    areaName: hub.area,
    earningsToday: 540,
    earningsWeek: 3450,
    earningsMonth: 13200,
    walletBalance: 1120,
    ridesCompletedToday: 6,
  })),
];

// Seed 12 Pending KYC Applicants & Unpaid Daily Fee records for Admin Queue
const pendingKycSeeds: DriverProfile[] = Array.from({ length: 12 }, (_, idx) => {
  const names = [
    'Arjun Sarkar', 'Debashis Roy', 'Ritu Banerjee', 'Koushik Paul',
    'Suman Halder', 'Tanmoy Bose', 'Piyali Dey', 'Bikram Saha',
    'Nandita Kar', 'Sourav Dutta', 'Tapas Maity', 'Anirban Pal',
  ];
  const areas = ['Howrah Station', 'Salt Lake Sec V', 'Esplanade', 'Sealdah', 'Shibpur', 'Ballygunge'];
  const vTypes: VehicleType[] = ['bike', 'toto', 'car', 'parcel'];
  const isFemale = idx === 2 || idx === 6 || idx === 8;
  return {
    id: `drv-kyc-${idx + 1}`,
    name: names[idx],
    phone: `+91 9830${idx} 510${10 + idx}`,
    photo: isFemale ? mohilaCaptainPhoto : primaryCaptainPhoto,
    vehicleType: vTypes[idx % 4],
    vehiclePlate: `WB-0${(idx % 6) + 1}-Y-${3100 + idx * 17}`,
    gender: isFemale ? 'F' : 'M',
    rating: 4.8,
    kycStatus: 'PENDING',
    kycDocs: {
      aadhaar: `XXXX-XXXX-${4100 + idx * 13}`,
      licence: `WB0${(idx % 6) + 1}-202300${3100 + idx}`,
      selfieUploaded: true,
      bankAccount: `SBI •••• ${2010 + idx * 7}`,
      upiId: `${names[idx].toLowerCase().replace(' ', '')}@okicici`,
      rcRequired: false,
      vehicleName: ['Hero HF Deluxe', 'Kinetic Safar Toto', 'Hyundai Aura Cab', 'TVS Jupiter Express'][idx % 4],
    },
    dailyFeePaid: idx % 2 === 0,
    accountStatus: 'INACTIVE',
    isOnline: false,
    currentPos: { lat: 22.56 + idx * 0.004, lng: 88.34 + idx * 0.006 },
    areaName: areas[idx % areas.length],
    earningsToday: 0,
    earningsWeek: 0,
    earningsMonth: 0,
    walletBalance: 150,
    ridesCompletedToday: 0,
  };
});

driversList.push(...pendingKycSeeds);

// Additional active/unpaid drivers to match realistic fleet overview (342 total, 156 online, 318 paid, 24 unpaid)
const baselineMetrics = {
  extraTotalDrivers: 342 - driversList.length,
  extraOnlineDrivers: 156 - driversList.filter((d) => d.isOnline).length,
  extraTotalRides: 553,
  extraTotalIncome: 48200,
  extraDailyPaid: 318 - driversList.filter((d) => d.dailyFeePaid).length,
  extraDailyUnpaid: 24 - driversList.filter((d) => !d.dailyFeePaid).length,
};

const seededHistory: RideRecord[] = [
  ['Howrah Junction Railway Station', 'Esplanade Metro, Kolkata', 'bike', 45, 3.2, 10, 'upi'],
  ['Salt Lake Sector V, IT Hub', 'City Centre 1, Salt Lake', 'toto', 60, 3.2, 12, 'wallet'],
  ['Park Street Crossing, Kolkata', 'Ballygunge Phari, South Kolkata', 'car', 120, 3.2, 14, 'upi'],
  ['Shibpur Botanical Garden Gate, Howrah', 'Howrah Junction Railway Station', 'parcel', 50, 3.2, 11, 'wallet'],
  ['Sealdah Station, Kolkata', 'Salt Lake Sector V, IT Hub', 'bike', 92, 7.1, 20, 'cash'],
  ['Esplanade Metro, Kolkata', 'Victoria Memorial North Gate', 'toto', 55, 2.8, 11, 'upi'],
  ['Salt Lake Sector V, IT Hub', 'New Town Eco Park Gate 1', 'car', 165, 5.7, 17, 'upi'],
  ['Howrah Junction Railway Station', 'Park Street Crossing, Kolkata', 'bike', 74, 5.6, 15, 'wallet'],
  ['Ballygunge Phari, South Kolkata', 'Sealdah Station, Kolkata', 'toto', 88, 5.1, 19, 'cash'],
  ['City Centre 1, Salt Lake', 'Esplanade Metro, Kolkata', 'car', 198, 7.5, 23, 'upi'],
  ['Shibpur Botanical Garden Gate, Howrah', 'Esplanade Metro, Kolkata', 'bike', 78, 5.9, 16, 'wallet'],
  ['Park Street Crossing, Kolkata', 'Salt Lake Sector V, IT Hub', 'parcel', 128, 8.2, 22, 'upi'],
].map((row, idx) => {
  const [pickupLabel, dropLabel, vType, fare, km, min, pay] = row as [
    string,
    string,
    VehicleType,
    number,
    number,
    number,
    PaymentMethod,
  ];
  return {
    id: `YTR-${1081 + idx}`,
    riderId: primaryUserAccount.id,
    riderPhone: primaryUserAccount.phone,
    riderName: primaryUserAccount.name,
    driverId: idx % 2 === 0 ? 'drv-01' : 'drv-02',
    driverName: idx % 2 === 0 ? 'Rohan Das' : 'Priya Chatterjee',
    driverPhone: idx % 2 === 0 ? '+91 98312 77801' : '+91 98318 22019',
    driverPhoto: idx % 2 === 0 ? primaryCaptainPhoto : mohilaCaptainPhoto,
    driverVehiclePlate: idx % 2 === 0 ? 'WB-12-Y-4821' : 'WB-04-T-9104',
    driverRating: 4.9,
    isMohilaDriver: idx % 2 !== 0,
    vehicleType: vType,
    pickup: { lat: 22.5726, lng: 88.3639, label: pickupLabel },
    drop: { lat: 22.5797, lng: 88.4317, label: dropLabel },
    distanceKm: km,
    durationMin: min,
    fare,
    driverPayout: Math.round(fare * 0.85),
    paymentMethod: pay,
    status: 'COMPLETED',
    startOtp: `${4100 + idx}`,
    mohilaSafety: idx % 2 !== 0,
    isScheduled: false,
    scheduledFor: null,
    parcelCategory: vType === 'parcel' ? 'Documents' : null,
    parcelProofPhoto: vType === 'parcel' ? 'Delivered & Signed at Gate' : null,
    driverCurrentPos: null,
    shareToken: `share-${1081 + idx}`,
    rating: 5,
    tipAmount: idx === 0 ? 20 : 0,
    chat: [],
    createdAt: new Date(Date.now() - (idx + 1) * 86400000).toISOString(),
    expiresAt: null,
  };
});

const extraCaptainRides: RideRecord[] = [
  {
    id: 'YTR-1078',
    riderPhone: '+91 98301 44210',
    riderName: 'Sourav Chatterjee',
    driverId: 'drv-01',
    driverName: 'Rohan Das',
    driverPhone: '+91 98312 77801',
    driverPhoto: primaryCaptainPhoto,
    driverVehiclePlate: 'WB-12-Y-4821',
    driverRating: 4.9,
    isMohilaDriver: false,
    vehicleType: 'bike',
    pickup: { lat: 22.5839, lng: 88.3426, label: 'Howrah Maidan Metro' },
    drop: { lat: 22.5726, lng: 88.3639, label: 'Dalhousie Square, Kolkata' },
    distanceKm: 4.1,
    durationMin: 13,
    fare: 56,
    driverPayout: Math.round(56 * 0.85),
    paymentMethod: 'upi',
    status: 'COMPLETED',
    startOtp: '3214',
    mohilaSafety: false,
    isScheduled: false,
    scheduledFor: null,
    parcelCategory: null,
    parcelProofPhoto: null,
    driverCurrentPos: null,
    shareToken: 'share-1078',
    rating: 5,
    tipAmount: 10,
    chat: [],
    createdAt: new Date(Date.now() - 1000 * 60 * 60 * 5).toISOString(),
    expiresAt: null,
  },
  {
    id: 'YTR-1079',
    riderPhone: '+91 98315 88902',
    riderName: 'Neha Sharma',
    driverId: 'drv-01',
    driverName: 'Rohan Das',
    driverPhone: '+91 98312 77801',
    driverPhoto: primaryCaptainPhoto,
    driverVehiclePlate: 'WB-12-Y-4821',
    driverRating: 4.9,
    isMohilaDriver: false,
    vehicleType: 'bike',
    pickup: { lat: 22.5646, lng: 88.3167, label: 'Shibpur Tram Depot, Howrah' },
    drop: { lat: 22.5551, lng: 88.3516, label: 'Park Street Crossing, Kolkata' },
    distanceKm: 6.4,
    durationMin: 18,
    fare: 84,
    driverPayout: Math.round(84 * 0.85),
    paymentMethod: 'cash',
    status: 'COMPLETED',
    startOtp: '7841',
    mohilaSafety: false,
    isScheduled: false,
    scheduledFor: null,
    parcelCategory: null,
    parcelProofPhoto: null,
    driverCurrentPos: null,
    shareToken: 'share-1079',
    rating: 5,
    tipAmount: 0,
    chat: [],
    createdAt: new Date(Date.now() - 1000 * 60 * 60 * 9).toISOString(),
    expiresAt: null,
  },
  {
    id: 'YTR-1080',
    riderPhone: '+91 98742 19033',
    riderName: 'Rahul Verma',
    driverId: 'drv-01',
    driverName: 'Rohan Das',
    driverPhone: '+91 98312 77801',
    driverPhoto: primaryCaptainPhoto,
    driverVehiclePlate: 'WB-12-Y-4821',
    driverRating: 4.9,
    isMohilaDriver: false,
    vehicleType: 'parcel',
    pickup: { lat: 22.5797, lng: 88.4317, label: 'Salt Lake Sector V, IT Hub' },
    drop: { lat: 22.5666, lng: 88.3704, label: 'Sealdah Station, Kolkata' },
    distanceKm: 6.8,
    durationMin: 21,
    fare: 96,
    driverPayout: Math.round(96 * 0.85),
    paymentMethod: 'wallet',
    status: 'COMPLETED',
    startOtp: '5519',
    mohilaSafety: false,
    isScheduled: false,
    scheduledFor: null,
    parcelCategory: 'Documents',
    parcelProofPhoto: 'Delivered · Gate Signature Verified',
    driverCurrentPos: null,
    shareToken: 'share-1080',
    rating: 5,
    tipAmount: 0,
    chat: [],
    createdAt: new Date(Date.now() - 1000 * 60 * 60 * 14).toISOString(),
    expiresAt: null,
  },
];

const ridesList: RideRecord[] = [...extraCaptainRides, ...seededHistory];

const initialDriverPayments: DriverPaymentRecord[] = [
  {
    id: 'PAY-CAP-901',
    driverId: 'drv-01',
    type: 'DAILY_PASS',
    amount: -15,
    method: 'UPI',
    reference: 'PASS-TODAY',
    description: 'Daily ₹15 Platform Pass (24h Duty Active)',
    status: 'DEBITED',
    createdAt: new Date(Date.now() - 1000 * 60 * 60 * 10).toISOString(),
  },
  {
    id: 'PAY-CAP-902',
    driverId: 'drv-01',
    type: 'WITHDRAWAL',
    amount: -600,
    method: 'UPI',
    reference: 'rohandas@okaxis',
    description: 'Instant Wallet Withdrawal to UPI',
    status: 'SETTLED',
    createdAt: new Date(Date.now() - 1000 * 60 * 60 * 28).toISOString(),
  },
  {
    id: 'PAY-CAP-903',
    driverId: 'drv-02',
    type: 'DAILY_PASS',
    amount: -15,
    method: 'WALLET',
    reference: 'PASS-TODAY',
    description: 'Daily ₹15 Platform Pass (24h Duty Active)',
    status: 'DEBITED',
    createdAt: new Date(Date.now() - 1000 * 60 * 60 * 9).toISOString(),
  },
];

const rideDriverPayments: DriverPaymentRecord[] = ridesList
  .filter((r) => r.status === 'COMPLETED' && r.driverId)
  .flatMap((r, idx): DriverPaymentRecord[] => {
    const items: DriverPaymentRecord[] = [
      {
        id: `PAY-RD-${1100 + idx}`,
        driverId: r.driverId!,
        type: 'RIDE_PAYOUT',
        amount: r.driverPayout,
        method: r.paymentMethod.toUpperCase() as 'UPI' | 'CASH' | 'WALLET',
        reference: r.id,
        description: `${r.vehicleType.toUpperCase()} trip with ${r.riderName} (${r.distanceKm} km)`,
        status: 'CREDITED',
        createdAt: r.createdAt,
      },
    ];
    if (r.tipAmount > 0) {
      items.push({
        id: `PAY-TIP-${1100 + idx}`,
        driverId: r.driverId!,
        type: 'TIP',
        amount: r.tipAmount,
        method: 'WALLET',
        reference: r.id,
        description: `Rider tip from ${r.riderName}`,
        status: 'CREDITED',
        createdAt: r.createdAt,
      });
    }
    return items;
  });

const driverPaymentsList: DriverPaymentRecord[] = [
  ...initialDriverPayments,
  ...rideDriverPayments,
].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

const dailyFeePaymentsList: DailyFeePaymentRecord[] = driversList
  .filter((d) => d.dailyFeePaid)
  .slice(0, 8)
  .map((d, idx) => ({
    id: `DF15-${401 + idx}`,
    driverId: d.id,
    driverName: d.name,
    vehiclePlate: d.vehiclePlate,
    paidDate: new Date().toISOString().slice(0, 10),
    paidAt: new Date(Date.now() - (idx + 1) * 1800000).toISOString(),
    method: idx % 3 === 0 ? 'UPI' : idx % 3 === 1 ? 'WALLET' : 'QR',
    amount: 15,
    driverStatus: d.accountStatus,
  }));

const manualDailyRequestsList: ManualDailyFeeRequest[] = [
  {
    id: 'MDR-501',
    driverId: 'drv-02',
    driverName: 'Priya Chatterjee',
    driverPhone: '+91 98318 22019',
    vehiclePlate: 'WB-04-T-9104',
    paymentMode: 'UPI',
    referenceNote: 'Manual ₹15 UPI transfer to Admin Desk (Auto-Approved)',
    amount: 15,
    status: 'APPROVED',
    createdAt: new Date(Date.now() - 1000 * 60 * 25).toISOString(),
  },
];

const demandZones: DemandZone[] = [
  { id: 'dz-1', name: 'Salt Lake Sector V, Kolkata', demandLevel: 'HIGH', multiplierNote: 'Peak IT Commute · Fast Dispatch', lat: 22.5797, lng: 88.4317, activeRequests: 38 },
  { id: 'dz-2', name: 'Howrah Junction, Howrah', demandLevel: 'HIGH', multiplierNote: 'Rail Arrival Rush', lat: 22.5839, lng: 88.3426, activeRequests: 29 },
  { id: 'dz-3', name: 'Connaught Place, New Delhi', demandLevel: 'HIGH', multiplierNote: 'NCR Metro Interchange', lat: 28.6315, lng: 77.2167, activeRequests: 44 },
  { id: 'dz-4', name: 'BKC, Mumbai', demandLevel: 'HIGH', multiplierNote: 'Corporate Hub Rush', lat: 19.0760, lng: 72.8777, activeRequests: 41 },
  { id: 'dz-5', name: 'MG Road & Koramangala, Bengaluru', demandLevel: 'BUSY', multiplierNote: 'Tech Corridor Demand', lat: 12.9716, lng: 77.5946, activeRequests: 33 },
  { id: 'dz-6', name: 'HITEC City, Hyderabad', demandLevel: 'BUSY', multiplierNote: 'IT Park Pickup Surge-Free', lat: 17.3850, lng: 78.4867, activeRequests: 25 },
  { id: 'dz-7', name: 'Chennai Central, Chennai', demandLevel: 'STEADY', multiplierNote: 'Rail & Bus Terminal', lat: 13.0827, lng: 80.2707, activeRequests: 19 },
];

const sosAlerts: SosAlert[] = [
  {
    id: 'SOS-402',
    rideId: 'YTR-1091',
    triggeredBy: 'user',
    personName: 'Rituparna Dey',
    phone: '+91 98304 99120',
    locationLabel: 'EM Bypass near Chingrighata',
    lat: 22.5633,
    lng: 88.4041,
    status: 'RESOLVED',
    createdAt: new Date(Date.now() - 3600000 * 4).toISOString(),
  },
];

const complaintsList: ComplaintItem[] = [
  {
    id: 'CMP-204',
    userId: 'usr-kol-01',
    fromName: 'Ananya Sen',
    phone: '+91 98301 44512',
    role: 'user',
    category: 'SAFETY',
    rideId: 'YTR-1091',
    subject: 'Requested helmet verification photo before Bike ride',
    description: 'Prefer verified helmet compliance photo before pickup starts.',
    status: 'OPEN',
    createdAt: new Date(Date.now() - 3600000 * 2).toISOString(),
  },
  {
    id: 'CMP-205',
    fromName: 'Rohan Das',
    role: 'driver',
    category: 'OTHER',
    subject: 'Howrah Bridge toll lane guidance query',
    status: 'RESOLVED',
    createdAt: new Date(Date.now() - 3600000 * 9).toISOString(),
  },
];

const broadcastsList: BroadcastMessage[] = [
  {
    id: 'BRD-101',
    title: 'Zero Surge Guarantee Across India',
    body: 'YATRA operates 24/7 with zero surge pricing. Captains keep 85% of every ride fare.',
    target: 'ALL',
    createdAt: new Date(Date.now() - 3600000 * 5).toISOString(),
  },
];

const driverSupportChats = new Map<string, ChatMessage[]>();

function getDriverSupportThread(driverId: string): ChatMessage[] {
  let thread = driverSupportChats.get(driverId);
  if (!thread) {
    thread = [
      {
        id: `sup-welcome-${driverId}`,
        senderRole: 'support',
        senderName: 'YATRA Captain Desk',
        type: 'text',
        text: 'Namaste Captain! Need route help, KYC updates, or payout support? Message the 24/7 Operations Desk or WhatsApp Business anytime.',
        channel: 'in_app',
        timestamp: new Date(Date.now() - 1800000).toISOString(),
      },
    ];
    driverSupportChats.set(driverId, thread);
  }
  return thread;
}

const userSupportChats = new Map<string, ChatMessage[]>();

function getUserSupportThread(userId: string): ChatMessage[] {
  let thread = userSupportChats.get(userId);
  if (!thread) {
    thread = [
      {
        id: `usup-welcome-${userId}`,
        senderRole: 'support',
        senderName: 'YATRA 24/7 Support Desk',
        type: 'text',
        text: 'Namaste! YATRA 24/7 Customer Care is live round-the-clock. Message us about any ride, fare, lost item, or safety issue.',
        channel: 'in_app',
        timestamp: new Date(Date.now() - 900000).toISOString(),
      },
    ];
    userSupportChats.set(userId, thread);
  }
  return thread;
}

function getAllUserSupportThreads(): UserSupportThread[] {
  const threads: UserSupportThread[] = [];
  for (const user of usersList) {
    const msgs = getUserSupportThread(user.id);
    const hasCustomerMessages = msgs.some((m) => m.senderRole === 'user');
    if (hasCustomerMessages || user.id === 'usr-kol-01') {
      threads.push({
        userId: user.id,
        userName: user.name,
        userPhone: user.phone,
        messages: msgs,
        lastMessageAt: msgs[msgs.length - 1]?.timestamp || new Date().toISOString(),
      });
    }
  }
  return threads.sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));
}

// ---------- WhatsApp Business Cloud API & 24/7 Tracking State ----------

const whatsappRuntimeConfig = {
  businessNumber: (process.env.WHATSAPP_BUSINESS_NUMBER || '+91 98300 00112').trim(),
  phoneNumberId: (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim(),
  accessToken: (process.env.WHATSAPP_BUSINESS_TOKEN || '').trim(),
  verifyToken: (process.env.WHATSAPP_VERIFY_TOKEN || '').trim(),
  appSecret: (process.env.WHATSAPP_APP_SECRET || '').trim(),
  webhookEnabled: true,
  webhookPath: '/api/webhooks/whatsapp',
  webhookCallbackUrl: '',
  requireWebhookSignature: false,
  webhookFields: ['messages', 'statuses'] as string[],
  webhookAutoReplyEnabled: true,
  webhookCustomerAutoReplyText:
    'Namaste {name}! YATRA 24/7 Support received your WhatsApp message and our team is tracking your request.',
  webhookDriverAutoReplyText:
    'Namaste Captain {name}! YATRA 24/7 Ops Desk received your WhatsApp message ({plate}) and is assisting you.',
  lastWebhookVerifyAt: null as string | null,
  lastWebhookEventAt: null as string | null,
  autoSyncCustomerSupport: true,
  autoSyncDriverSupport: true,
  autoSyncSosAlerts: true,
  otpEnabled: true,
  requireRegistrationOtp: true,
  adminDemoOtpEnabled: true,
  otpTemplateName: (process.env.WHATSAPP_OTP_TEMPLATE_NAME || '').trim(),
  otpTemplateLanguage: (['en_US', 'en', 'hi'].includes(
    (process.env.WHATSAPP_OTP_TEMPLATE_LANG || '').trim()
  )
    ? (process.env.WHATSAPP_OTP_TEMPLATE_LANG || '').trim()
    : 'en_US') as 'en_US' | 'en' | 'hi',
  otpTemplateIncludeButton: true,
  otpCodeLength: 6 as 4 | 6,
  otpExpiryMinutes: 5,
  adminWhatsAppPhone: (process.env.WHATSAPP_ADMIN_PHONE || '').trim(),
  adminOtpEmail: (process.env.ADMIN_OTP_EMAIL || '').trim(),
};

function maskSecretValue(secret: string): string {
  const s = secret.trim();
  if (!s) return '';
  if (s.length <= 8) return '••••';
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

function isWhatsAppCloudApiConfigured(): boolean {
  return Boolean(
    whatsappRuntimeConfig.accessToken.trim() &&
      whatsappRuntimeConfig.phoneNumberId.trim()
  );
}

function toE164Digits(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

const whatsappMessagesLog: WhatsAppMessageRecord[] = [
  {
    id: 'wa-seed-cust-1',
    direction: 'INBOUND',
    partyRole: 'user',
    partyId: 'usr-kol-01',
    partyName: 'Ananya Sen',
    phone: '+91 98301 44512',
    category: 'SUPPORT_247',
    text: 'Hi YATRA 24/7 Care, please share GST invoice for my morning ride YTR-1091.',
    deliveryStatus: 'RECEIVED',
    source: 'whatsapp_webhook',
    timestamp: new Date(Date.now() - 42 * 60000).toISOString(),
  },
  {
    id: 'wa-seed-cust-2',
    direction: 'OUTBOUND',
    partyRole: 'user',
    partyId: 'usr-kol-01',
    partyName: 'Ananya Sen',
    phone: '+91 98301 44512',
    category: 'SUPPORT_247',
    text: 'YATRA 24/7 Support: Invoice for YTR-1091 (₹126) has been sent to ananya.sen@example.com.',
    deliveryStatus: 'QUEUED_LOCAL_RELAY',
    source: 'admin_console',
    timestamp: new Date(Date.now() - 40 * 60000).toISOString(),
  },
  {
    id: 'wa-seed-drv-1',
    direction: 'INBOUND',
    partyRole: 'driver',
    partyId: 'drv-01',
    partyName: 'Rohan Das',
    phone: '+91 98311 20011',
    category: 'DAILY_PASS',
    text: 'Daily ₹15 pass renewed on UPI. Ready for Howrah Bridge shift.',
    deliveryStatus: 'RECEIVED',
    source: 'whatsapp_webhook',
    timestamp: new Date(Date.now() - 25 * 60000).toISOString(),
  },
];

async function sendWhatsAppCloudMessage(params: {
  toPhone: string;
  text: string;
  partyRole: 'user' | 'driver' | 'unknown';
  partyId?: string;
  partyName: string;
  category: WhatsAppMessageRecord['category'];
  source: WhatsAppMessageRecord['source'];
}): Promise<WhatsAppMessageRecord> {
  const token = whatsappRuntimeConfig.accessToken.trim();
  const phoneNumberId = whatsappRuntimeConfig.phoneNumberId.trim();
  const cleanText = params.text.trim().slice(0, 1024);
  const recipientDigits = toE164Digits(params.toPhone);
  const nowIso = new Date().toISOString();

  let deliveryStatus: WhatsAppMessageRecord['deliveryStatus'] = 'QUEUED_LOCAL_RELAY';
  let wamid: string | undefined;

  if (token && phoneNumberId && recipientDigits.length >= 10) {
    try {
      const resp = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: recipientDigits,
          type: 'text',
          text: { preview_url: false, body: cleanText },
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { messages?: Array<{ id?: string }> };
        wamid = data.messages?.[0]?.id;
        deliveryStatus = 'SENT_CLOUD_API';
      } else {
        deliveryStatus = 'FAILED';
      }
    } catch {
      deliveryStatus = 'FAILED';
    }
  }

  const record: WhatsAppMessageRecord = {
    id: `wa-${Date.now()}-${crypto.randomInt(100, 999)}`,
    wamid,
    direction: 'OUTBOUND',
    partyRole: params.partyRole,
    partyId: params.partyId,
    partyName: params.partyName,
    phone: params.toPhone,
    category: params.category,
    text: cleanText,
    deliveryStatus,
    source: params.source,
    timestamp: nowIso,
  };
  whatsappMessagesLog.unshift(record);
  if (whatsappMessagesLog.length > 300) {
    whatsappMessagesLog.length = 300;
  }
  return record;
}

function maskPhoneNumber(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) return '••••';
  return `+${digits.slice(0, Math.max(2, digits.length - 10))} ••••• ${digits.slice(-4)}`;
}

async function sendWhatsAppOtpMessage(params: {
  toPhone: string;
  code: string;
  expiryMinutes: number;
  partyRole: 'user' | 'driver' | 'unknown';
  partyId?: string;
  partyName: string;
  source: WhatsAppMessageRecord['source'];
}): Promise<WhatsAppMessageRecord & { errorDetail?: string }> {
  const token = whatsappRuntimeConfig.accessToken.trim();
  const phoneNumberId = whatsappRuntimeConfig.phoneNumberId.trim();
  const recipientDigits = toE164Digits(params.toPhone);
  const templateName = whatsappRuntimeConfig.otpTemplateName.trim();
  const templateLang = whatsappRuntimeConfig.otpTemplateLanguage;
  const includeButton = whatsappRuntimeConfig.otpTemplateIncludeButton;
  const nowIso = new Date().toISOString();

  let deliveryStatus: WhatsAppMessageRecord['deliveryStatus'] = 'QUEUED_LOCAL_RELAY';
  let wamid: string | undefined;
  let errorDetail: string | undefined;

  if (token && phoneNumberId && recipientDigits.length >= 10) {
    try {
      const templateComponents: Array<Record<string, unknown>> = [
        {
          type: 'body',
          parameters: [{ type: 'text', text: params.code }],
        },
      ];
      if (includeButton) {
        templateComponents.push({
          type: 'button',
          sub_type: 'url',
          index: '0',
          parameters: [{ type: 'text', text: params.code }],
        });
      }

      const payload = templateName
        ? {
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: recipientDigits,
            type: 'template',
            template: {
              name: templateName,
              language: { code: templateLang },
              components: templateComponents,
            },
          }
        : {
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: recipientDigits,
            type: 'text',
            text: {
              preview_url: false,
              body: `YATRA Login OTP: ${params.code}. Valid for ${params.expiryMinutes} minutes. Do not share this code with anyone.`,
            },
          };

      const resp = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(8000),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { messages?: Array<{ id?: string }> };
        wamid = data.messages?.[0]?.id;
        deliveryStatus = 'SENT_CLOUD_API';
      } else {
        deliveryStatus = 'FAILED';
        const errData = (await resp.json().catch(() => ({}))) as {
          error?: { message?: string; code?: number };
        };
        const errCode = errData.error?.code ? ` (#${errData.error.code})` : '';
        errorDetail = errData.error?.message
          ? `${errData.error.message}${errCode}`
          : `Meta Graph API returned HTTP ${resp.status}`;
      }
    } catch (err) {
      deliveryStatus = 'FAILED';
      errorDetail = err instanceof Error ? err.message : 'Network error reaching Meta Graph API.';
    }
  }

  // Always mask the actual OTP digits inside the audit log
  const maskedPreview = '*'.repeat(params.code.length);
  const record: WhatsAppMessageRecord = {
    id: `wa-otp-${Date.now()}-${crypto.randomInt(100, 999)}`,
    wamid,
    direction: 'OUTBOUND',
    partyRole: params.partyRole,
    partyId: params.partyId,
    partyName: params.partyName,
    phone: params.toPhone,
    category: 'OTP_LOGIN',
    text: templateName
      ? `WhatsApp Auth Template "${templateName}" (${templateLang}) OTP (${maskedPreview}) dispatched · expires in ${params.expiryMinutes}m.`
      : `WhatsApp Login OTP (${maskedPreview}) dispatched · expires in ${params.expiryMinutes}m.`,
    deliveryStatus,
    source: params.source,
    timestamp: nowIso,
  };
  whatsappMessagesLog.unshift(record);
  if (whatsappMessagesLog.length > 300) {
    whatsappMessagesLog.length = 300;
  }
  return errorDetail ? { ...record, errorDetail } : record;
}

function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

function isValidEmailAddress(email: string): boolean {
  const normalized = normalizeEmail(email);
  if (normalized.length < 5 || normalized.length > 120) return false;
  return /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(normalized);
}

function maskEmail(email: string): string {
  const normalized = normalizeEmail(email);
  const atIdx = normalized.indexOf('@');
  if (atIdx <= 1) return `••••${atIdx >= 0 ? normalized.slice(atIdx) : ''}`;
  const local = normalized.slice(0, atIdx);
  const domain = normalized.slice(atIdx);
  return `${local.slice(0, 2)}${'•'.repeat(Math.min(4, Math.max(2, local.length - 2)))}${domain}`;
}

function isEmailDeliveryConfigured(): boolean {
  return Boolean((process.env.RESEND_API_KEY || '').trim());
}

async function sendEmailOtpCode(params: {
  toEmail: string;
  code: string;
  expiryMinutes: number;
  purpose: 'login' | 'register_user' | 'register_driver';
  partyName: string;
}): Promise<{ deliveryStatus: 'SENT_EMAIL_API' | 'QUEUED_LOCAL_RELAY' | 'FAILED'; errorDetail?: string }> {
  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  const fromAddress = (process.env.EMAIL_FROM || 'YATRA <onboarding@resend.dev>').trim();
  if (!apiKey) {
    return { deliveryStatus: 'QUEUED_LOCAL_RELAY' };
  }
  const purposeLabel =
    params.purpose === 'register_user'
      ? 'Rider Registration'
      : params.purpose === 'register_driver'
        ? 'Captain Registration'
        : 'Account Sign-In';
  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromAddress,
        to: [params.toEmail],
        subject: `YATRA Verification Code: ${params.code} (${purposeLabel})`,
        text: `Namaste ${params.partyName},\n\nYour YATRA ${purposeLabel} verification code is: ${params.code}\nThis code expires in ${params.expiryMinutes} minutes.\n\nIf you did not request this code, please ignore this email.`,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (resp.ok) {
      return { deliveryStatus: 'SENT_EMAIL_API' };
    }
    const errData = (await resp.json().catch(() => ({}))) as { message?: string };
    return {
      deliveryStatus: 'FAILED',
      errorDetail: errData.message || `Email delivery API returned HTTP ${resp.status}`,
    };
  } catch (err) {
    return {
      deliveryStatus: 'FAILED',
      errorDetail: err instanceof Error ? err.message : 'Network error reaching Email delivery API.',
    };
  }
}

function getWhatsAppBusinessStatus(): WhatsAppConnectionStatus {
  const appUrl = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const totalOutbound = whatsappMessagesLog.filter((m) => m.direction === 'OUTBOUND').length;
  const totalInbound = whatsappMessagesLog.filter((m) => m.direction === 'INBOUND').length;
  const totalOtpSent = whatsappMessagesLog.filter((m) => m.category === 'OTP_LOGIN').length;
  const computedWebhookUrl =
    whatsappRuntimeConfig.webhookCallbackUrl.trim() ||
    `${appUrl}${whatsappRuntimeConfig.webhookPath}`;
  return {
    mode: isWhatsAppCloudApiConfigured() ? 'CLOUD_API_CONNECTED' : 'LOCAL_RELAY',
    businessNumber: whatsappRuntimeConfig.businessNumber,
    phoneNumberId: whatsappRuntimeConfig.phoneNumberId,
    accessTokenConfigured: Boolean(whatsappRuntimeConfig.accessToken.trim()),
    maskedAccessToken: maskSecretValue(whatsappRuntimeConfig.accessToken),
    maskedVerifyToken: maskSecretValue(whatsappRuntimeConfig.verifyToken),
    webhookUrl: computedWebhookUrl,
    webhookEnabled: whatsappRuntimeConfig.webhookEnabled,
    webhookPath: whatsappRuntimeConfig.webhookPath,
    webhookCallbackUrl: whatsappRuntimeConfig.webhookCallbackUrl,
    verifyTokenConfigured: Boolean(whatsappRuntimeConfig.verifyToken.trim()),
    appSecretConfigured: Boolean(whatsappRuntimeConfig.appSecret.trim()),
    requireWebhookSignature: whatsappRuntimeConfig.requireWebhookSignature,
    webhookFields: [...whatsappRuntimeConfig.webhookFields],
    webhookAutoReplyEnabled: whatsappRuntimeConfig.webhookAutoReplyEnabled,
    webhookCustomerAutoReplyText: whatsappRuntimeConfig.webhookCustomerAutoReplyText,
    webhookDriverAutoReplyText: whatsappRuntimeConfig.webhookDriverAutoReplyText,
    lastWebhookVerifyAt: whatsappRuntimeConfig.lastWebhookVerifyAt,
    lastWebhookEventAt: whatsappRuntimeConfig.lastWebhookEventAt,
    autoSyncCustomerSupport: whatsappRuntimeConfig.autoSyncCustomerSupport,
    autoSyncDriverSupport: whatsappRuntimeConfig.autoSyncDriverSupport,
    autoSyncSosAlerts: whatsappRuntimeConfig.autoSyncSosAlerts,
    otpEnabled: whatsappRuntimeConfig.otpEnabled,
    requireRegistrationOtp: whatsappRuntimeConfig.requireRegistrationOtp,
    adminDemoOtpEnabled: whatsappRuntimeConfig.adminDemoOtpEnabled,
    otpTemplateName: whatsappRuntimeConfig.otpTemplateName,
    otpTemplateLanguage: whatsappRuntimeConfig.otpTemplateLanguage,
    otpTemplateIncludeButton: whatsappRuntimeConfig.otpTemplateIncludeButton,
    otpCodeLength: whatsappRuntimeConfig.otpCodeLength,
    otpExpiryMinutes: whatsappRuntimeConfig.otpExpiryMinutes,
    adminWhatsAppPhone: whatsappRuntimeConfig.adminWhatsAppPhone,
    totalOtpSent,
    totalOutboundMessages: totalOutbound,
    totalInboundMessages: totalInbound,
    lastEventAt: whatsappMessagesLog[0]?.timestamp ?? null,
  };
}

function buildWhatsAppTrackedContacts(): WhatsAppTrackedContact[] {
  const contacts: WhatsAppTrackedContact[] = [];

  for (const user of usersList) {
    const userPhoneNorm = normalizePhoneLast10(user.phone);
    const activeRide = ridesList.find(
      (r) =>
        isRideOwnedByUser(r, user) &&
        (r.status === 'PENDING_DRIVER' || r.status === 'ACCEPTED' || r.status === 'ARRIVED' || r.status === 'IN_PROGRESS')
    );
    const activeSos = sosAlerts.find(
      (a) =>
        a.status === 'OPEN' &&
        a.triggeredBy === 'user' &&
        (a.userId === user.id || (Boolean(userPhoneNorm) && normalizePhoneLast10(a.phone) === userPhoneNorm))
    );
    const totalRides = ridesList.filter((r) => isRideOwnedByUser(r, user)).length;
    const openComplaints = complaintsList.filter(
      (c) => c.role === 'user' && (c.userId === user.id || c.fromName === user.name) && c.status !== 'RESOLVED'
    ).length;
    const supportMsgs = getUserSupportThread(user.id);
    const waMsgs = whatsappMessagesLog.filter(
      (m) =>
        m.partyRole === 'user' &&
        (m.partyId === user.id || (Boolean(userPhoneNorm) && normalizePhoneLast10(m.phone) === userPhoneNorm))
    );

    contacts.push({
      key: `user:${user.id}`,
      role: 'user',
      id: user.id,
      name: user.name,
      phone: user.phone,
      locationLabel: activeSos ? activeSos.locationLabel : user.homeLocation.label,
      lat: activeSos ? activeSos.lat : user.homeLocation.lat,
      lng: activeSos ? activeSos.lng : user.homeLocation.lng,
      statusLabel: activeSos ? 'SOS OPEN' : activeRide ? `RIDE ${activeRide.status}` : 'RIDER VERIFIED',
      activeRideId: activeRide?.id ?? null,
      activeRideSummary: activeRide
        ? `${activeRide.pickup.label} → ${activeRide.drop.label} (₹${activeRide.fare})`
        : null,
      supportMessagesCount: supportMsgs.filter((m) => m.senderRole === 'user').length,
      lastWhatsAppAt: waMsgs[0]?.timestamp ?? null,
      whatsappMessages: waMsgs.slice(0, 40),
      walletBalance: user.walletBalance,
      homeLabel: user.homeLocation.label,
      officeLabel: user.officeLocation.label,
      activeSosId: activeSos?.id ?? null,
      totalRidesCount: totalRides,
      openComplaintsCount: openComplaints,
    });
  }

  for (const drv of driversList) {
    const drvPhoneNorm = normalizePhoneLast10(drv.phone);
    const activeRide = ridesList.find(
      (r) =>
        r.driverId === drv.id &&
        (r.status === 'ACCEPTED' || r.status === 'ARRIVED' || r.status === 'IN_PROGRESS')
    );
    const supportMsgs = getDriverSupportThread(drv.id);
    const waMsgs = whatsappMessagesLog.filter(
      (m) =>
        m.partyRole === 'driver' &&
        (m.partyId === drv.id || (Boolean(drvPhoneNorm) && normalizePhoneLast10(m.phone) === drvPhoneNorm))
    );

    contacts.push({
      key: `driver:${drv.id}`,
      role: 'driver',
      id: drv.id,
      name: drv.name,
      phone: drv.phone,
      locationLabel: drv.areaName,
      lat: drv.currentPos.lat,
      lng: drv.currentPos.lng,
      statusLabel: drv.isOnline
        ? `ONLINE · ${drv.accountStatus}`
        : `${drv.accountStatus} · KYC ${drv.kycStatus}`,
      activeRideId: activeRide?.id ?? null,
      activeRideSummary: activeRide
        ? `${activeRide.pickup.label} → ${activeRide.drop.label} (₹${activeRide.fare})`
        : null,
      supportMessagesCount: supportMsgs.filter((m) => m.senderRole === 'driver').length,
      lastWhatsAppAt: waMsgs[0]?.timestamp ?? null,
      whatsappMessages: waMsgs.slice(0, 40),
      vehicleType: drv.vehicleType,
      vehiclePlate: drv.vehiclePlate,
      kycStatus: drv.kycStatus,
      accountStatus: drv.accountStatus,
      isOnline: drv.isOnline,
      dailyFeePaid: drv.dailyFeePaid,
      rating: drv.rating,
      earningsToday: drv.earningsToday,
      ridesCompletedToday: drv.ridesCompletedToday,
      walletBalance: drv.walletBalance,
    });
  }

  return contacts.sort((a, b) => {
    const aTime = a.lastWhatsAppAt ? new Date(a.lastWhatsAppAt).getTime() : 0;
    const bTime = b.lastWhatsAppAt ? new Date(b.lastWhatsAppAt).getTime() : 0;
    if (aTime !== bTime) return bTime - aTime;
    if (a.activeSosId && !b.activeSosId) return -1;
    if (!a.activeSosId && b.activeSosId) return 1;
    return (b.supportMessagesCount || 0) - (a.supportMessagesCount || 0);
  });
}

function computeFareServer(vehicleType: VehicleType, distanceKm: number): { fare: number; driverPayout: number } {
  let base = fareConfig.bikeBase;
  let perKm = fareConfig.bikePerKm;
  if (vehicleType === 'toto') {
    base = fareConfig.totoBase;
    perKm = fareConfig.totoPerKm;
  } else if (vehicleType === 'car') {
    base = fareConfig.carBase;
    perKm = fareConfig.carPerKm;
  } else if (vehicleType === 'parcel') {
    base = fareConfig.parcelBase;
    perKm = fareConfig.parcelPerKm;
  }
  const fare = Math.max(25, Math.round(base + distanceKm * perKm));
  const driverPayout = Math.round(fare * 0.85);
  return { fare, driverPayout };
}

function getPrimaryCaptain(): DriverProfile {
  return driversList.find((d) => d.id === 'drv-01') ?? driversList[0];
}

function normalizePhoneLast10(raw: string): string {
  return raw.replace(/\D/g, '').slice(-10);
}

function getPrimaryUser(): UserProfile {
  return usersList.find((u) => u.id === 'usr-kol-01') ?? usersList[0];
}

function findUserById(userId?: string): UserProfile | null {
  if (!userId) return null;
  return usersList.find((u) => u.id === userId) ?? null;
}

function findDriverById(driverId?: string): DriverProfile | null {
  if (!driverId) return null;
  return driversList.find((d) => d.id === driverId) ?? null;
}

function isRideOwnedByUser(ride: RideRecord, user: UserProfile): boolean {
  if (ride.riderId) {
    return ride.riderId === user.id;
  }
  const userPhoneNorm = normalizePhoneLast10(user.phone);
  return Boolean(userPhoneNorm) && normalizePhoneLast10(ride.riderPhone) === userPhoneNorm;
}

function getUserState(userId: string): UserPortalState {
  const user = findUserById(userId);
  if (!user) {
    throw new Error(`Authenticated user record not found: ${userId}`);
  }
  const activeRide =
    ridesList.find(
      (r) =>
        isRideOwnedByUser(r, user) &&
        (r.status === 'PENDING_DRIVER' || r.status === 'ACCEPTED' || r.status === 'ARRIVED' || r.status === 'IN_PROGRESS')
    ) ?? null;

  const history = ridesList
    .filter(
      (r) =>
        isRideOwnedByUser(r, user) &&
        (r.status === 'COMPLETED' || r.status === 'SCHEDULED' || r.status === 'CANCELLED')
    )
    .slice(0, 15);

  const userPhoneNorm = normalizePhoneLast10(user.phone);
  const activeSosAlert =
    sosAlerts.find(
      (a) =>
        a.status === 'OPEN' &&
        a.triggeredBy === 'user' &&
        (a.userId === user.id || (Boolean(userPhoneNorm) && normalizePhoneLast10(a.phone) === userPhoneNorm))
    ) ?? null;

  return {
    user,
    fares: fareConfig,
    activeRide,
    activeSosAlert,
    history,
    broadcasts: broadcastsList.filter((b) => b.target === 'ALL' || b.target === 'USERS'),
    supportChat: getUserSupportThread(user.id),
    complaints: complaintsList.filter(
      (c) => c.role === 'user' && (c.userId === user.id || c.fromName === user.name)
    ),
    whatsappBusinessNumber: whatsappRuntimeConfig.businessNumber,
    whatsappCloudActive: isWhatsAppCloudApiConfigured(),
    nearbyDrivers: driversList
      .filter((d) => d.isOnline && d.accountStatus === 'ACTIVE' && d.kycStatus === 'APPROVED')
      .map((d) => ({
        id: d.id,
        name: d.name,
        vehicleType: d.vehicleType,
        lat: d.currentPos.lat,
        lng: d.currentPos.lng,
        isMohila: d.gender === 'F',
      })),
  };
}

function computeDriverEarningsAnalytics(driver: DriverProfile): DriverEarningsAnalytics {
  const todayIncome = Math.max(driver.earningsToday, 450);
  const todayRides = Math.max(driver.ridesCompletedToday, 6);
  const dailyLabels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Today'];
  const dailyWeights = [0.78, 0.85, 0.92, 0.88, 1.15, 1.24, 1.0];
  const dailyTrend: EarningsSeriesPoint[] = dailyLabels.map((label, idx) => {
    const income = idx === 6 ? todayIncome : Math.round(todayIncome * dailyWeights[idx]);
    const rides = idx === 6 ? todayRides : Math.max(4, Math.round(todayRides * dailyWeights[idx]));
    return {
      label,
      income,
      rides,
      avgPerRide: Math.round(income / Math.max(1, rides)),
      isPeak: idx === 4 || idx === 5,
    };
  });

  const weekBase = Math.max(driver.earningsWeek, 3200);
  const weeklyTrend: EarningsSeriesPoint[] = ['W-5', 'W-4', 'W-3', 'W-2', 'Last Wk', 'This Wk'].map((label, idx) => {
    const factor = [0.82, 0.88, 0.94, 1.06, 0.98, 1.0][idx];
    const income = idx === 5 ? weekBase : Math.round(weekBase * factor);
    const rides = Math.max(24, Math.round(income / 68));
    return {
      label,
      income,
      rides,
      avgPerRide: Math.round(income / rides),
      isPeak: idx === 3,
    };
  });

  const monthBase = Math.max(driver.earningsMonth, 12500);
  const monthlyTrend: EarningsSeriesPoint[] = ['Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov'].map((label, idx) => {
    const factor = [0.81, 0.87, 0.93, 1.05, 1.12, 1.0][idx];
    const income = idx === 5 ? monthBase : Math.round(monthBase * factor);
    const rides = Math.max(95, Math.round(income / 70));
    return {
      label,
      income,
      rides,
      avgPerRide: Math.round(income / rides),
      isPeak: idx === 4,
    };
  });

  const peakHours: PeakHourSlot[] = [
    { slotLabel: '07:00 – 10:00', income: Math.round(todayIncome * 0.28), rides: Math.max(2, Math.round(todayRides * 0.25)), isPeak: true, demandNote: 'Morning Office & Rail Commute' },
    { slotLabel: '10:00 – 14:00', income: Math.round(todayIncome * 0.18), rides: Math.max(1, Math.round(todayRides * 0.2)), isPeak: false, demandNote: 'Midday Errands & Parcel Rush' },
    { slotLabel: '14:00 – 17:00', income: Math.round(todayIncome * 0.16), rides: Math.max(1, Math.round(todayRides * 0.18)), isPeak: false, demandNote: 'Steady Market & Campus Trips' },
    { slotLabel: '17:00 – 21:00', income: Math.round(todayIncome * 0.38), rides: Math.max(3, Math.round(todayRides * 0.37)), isPeak: true, demandNote: 'Evening IT Hub Peak Dispatch' },
  ];

  const bestDay = dailyTrend.reduce((best, cur) => (cur.income > best.income ? cur : best), dailyTrend[0]);
  return {
    avgEarningsPerRide: Math.round(todayIncome / Math.max(1, todayRides)),
    bestDayLabel: bestDay.label,
    bestHourSlot: '17:00 – 21:00',
    dailyTrend,
    weeklyTrend,
    monthlyTrend,
    peakHours,
  };
}

function computeAdminPerformanceAnalytics(): AdminPerformanceAnalytics {
  const ratedRides = ridesList.filter((r) => r.rating !== null);
  const sumRatings = ratedRides.reduce((acc, r) => acc + (r.rating ?? 5), 0);
  const overallAvgRating = ratedRides.length > 0 ? Math.round((sumRatings / ratedRides.length) * 100) / 100 : 4.88;
  const positiveCountTotal = ratedRides.filter((r) => (r.rating ?? 5) >= 4).length;
  const positiveFeedbackRate = ratedRides.length > 0 ? Math.round((positiveCountTotal / ratedRides.length) * 100) : 96;

  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const dailyFeedbackTrends = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(Date.now() - (6 - i) * 86400000);
    const positiveCount = 54 + ((i * 11) % 24);
    const needsReviewCount = 2 + (i % 3);
    return {
      dateIso: d.toISOString().slice(0, 10),
      dayLabel: i === 6 ? 'Today' : dayNames[d.getDay()],
      avgRating: Math.round((4.78 + (i % 4) * 0.04) * 100) / 100,
      positiveCount,
      needsReviewCount,
      totalCount: positiveCount + needsReviewCount,
    };
  });

  const ratingDistribution = [
    { stars: 5, count: Math.max(12, ratedRides.filter((r) => r.rating === 5).length + 412) },
    { stars: 4, count: ratedRides.filter((r) => r.rating === 4).length + 68 },
    { stars: 3, count: ratedRides.filter((r) => r.rating === 3).length + 14 },
    { stars: 2, count: ratedRides.filter((r) => r.rating === 2).length + 5 },
    { stars: 1, count: ratedRides.filter((r) => r.rating === 1).length + 2 },
  ];

  const topicMap = new Map<string, number>([
    ['Safe Driving', 194],
    ['On-Time Pickup', 148],
    ['Polite Captain', 112],
    ['Clean Vehicle', 86],
    ['Route Delay', 11],
  ]);
  for (const r of ratedRides) {
    if (r.feedbackTag) {
      topicMap.set(r.feedbackTag, (topicMap.get(r.feedbackTag) ?? 0) + 1);
    }
  }
  const feedbackTopics = Array.from(topicMap.entries()).map(([topic, count]) => ({
    topic,
    count,
    sentiment: (topic === 'Route Delay' ? 'attention' : 'positive') as 'positive' | 'attention',
  }));

  const vehicles: VehicleType[] = ['bike', 'toto', 'car', 'parcel'];
  const averageRatingByVehicle = vehicles.map((vt) => {
    const matchingDrivers = driversList.filter((d) => d.vehicleType === vt);
    const avg = matchingDrivers.length > 0
      ? matchingDrivers.reduce((s, d) => s + d.rating, 0) / matchingDrivers.length
      : 4.85;
    const ratedCount = ratedRides.filter((r) => r.vehicleType === vt).length + 90;
    return {
      vehicleType: vt,
      avgRating: Math.round(avg * 100) / 100,
      driverCount: matchingDrivers.length,
      ratedRides: ratedCount,
    };
  });

  return {
    overallAvgRating,
    totalRatedRides: ratedRides.length + 501,
    positiveFeedbackRate,
    dailyFeedbackTrends,
    ratingDistribution,
    feedbackTopics,
    averageRatingByVehicle,
  };
}

function getDriverState(driverId: string): DriverPortalState {
  const driver = findDriverById(driverId);
  if (!driver) {
    throw new Error(`Authenticated driver record not found: ${driverId}`);
  }
  const activeRide =
    ridesList.find(
      (r) => r.driverId === driver.id && (r.status === 'ACCEPTED' || r.status === 'ARRIVED' || r.status === 'IN_PROGRESS')
    ) ?? null;

  const canReceiveRequest =
    driver.kycStatus === 'APPROVED' &&
    driver.dailyFeePaid &&
    driver.accountStatus === 'ACTIVE' &&
    driver.isOnline &&
    !activeRide;

  const redactRideForDriver = (r: RideRecord): RideRecord => ({
    ...r,
    riderPhone: '',
    startOtp: '',
    shareToken: '',
  });

  const incomingRide = canReceiveRequest
    ? (() => {
        const next = ridesList.find((r) => r.status === 'PENDING_DRIVER' && (!r.expiresAt || r.expiresAt > Date.now()));
        return next ? redactRideForDriver(next) : null;
      })()
    : null;

  const riderHistory = ridesList
    .filter((r) => r.driverId === driver.id && (r.status === 'COMPLETED' || r.status === 'CANCELLED'))
    .slice(0, 20)
    .map(redactRideForDriver);

  const paymentHistory = driverPaymentsList
    .filter((p) => p.driverId === driver.id)
    .slice(0, 30);

  const pendingManualDailyRequest =
    manualDailyRequestsList.find((r) => r.driverId === driver.id && r.status === 'PENDING') ?? null;

  const nearbySosAlerts = sosAlerts
    .filter((a) => a.status === 'OPEN' && a.triggeredBy === 'user')
    .map((a) =>
      redactSosAlertForDriver(
        a,
        computeDistanceKm(driver.currentPos, { lat: a.lat, lng: a.lng })
      )
    )
    .filter((a) => (a.notifiedCaptainIds?.includes(driver.id) ?? false) || (a.distanceKm ?? 0) <= 25)
    .sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0));

  const localizedDemandZones: DemandZone[] =
    computeDistanceKm(driver.currentPos, { lat: 22.5726, lng: 88.3639 }) <= 45
      ? demandZones
      : (() => {
          const nearestHub = findNearestIndiaArea(driver.currentPos.lat, driver.currentPos.lng);
          const primaryName = driver.areaName || nearestHub.areaName;
          const regionalHubs = INDIA_LOCATIONS.filter(
            (loc) =>
              loc.state.toLowerCase() === nearestHub.state.toLowerCase() &&
              loc.label.toLowerCase() !== primaryName.toLowerCase() &&
              computeDistanceKm(driver.currentPos, { lat: loc.lat, lng: loc.lng }) >= 0.8
          ).slice(0, 3);
          const primaryZone: DemandZone = {
            id: `dz-local-0`,
            name: primaryName,
            demandLevel: 'HIGH',
            multiplierNote: 'High local rider demand · Zero Surge',
            lat: driver.currentPos.lat,
            lng: driver.currentPos.lng,
            activeRequests: 14,
          };
          const secondaryZones: DemandZone[] =
            regionalHubs.length > 0
              ? regionalHubs.map((hub, idx) => ({
                  id: `dz-local-${idx + 1}`,
                  name: hub.label,
                  demandLevel: idx === 0 ? 'BUSY' : 'STEADY',
                  multiplierNote: `${hub.city} · Active commuter hub`,
                  lat: hub.lat,
                  lng: hub.lng,
                  activeRequests: Math.max(5, 11 - idx * 2),
                }))
              : [
                  {
                    id: 'dz-local-1',
                    name: `${nearestHub.city} Railway / Metro Hub`,
                    demandLevel: 'BUSY',
                    multiplierNote: 'Peak transit demand',
                    lat: driver.currentPos.lat + 0.015,
                    lng: driver.currentPos.lng + 0.016,
                    activeRequests: 10,
                  },
                  {
                    id: 'dz-local-2',
                    name: `${nearestHub.city} Market & Business Center`,
                    demandLevel: 'STEADY',
                    multiplierNote: 'Steady parcel & Toto trips',
                    lat: driver.currentPos.lat - 0.014,
                    lng: driver.currentPos.lng + 0.012,
                    activeRequests: 7,
                  },
                ];
          return [primaryZone, ...secondaryZones];
        })();

  const syncedDriver: DriverProfile = {
    ...driver,
    kycDocs: {
      ...driver.kycDocs,
      locked: isDriverKycSubmitted(driver),
    },
  };

  return {
    driver: syncedDriver,
    fares: fareConfig,
    incomingRide,
    activeRide: activeRide ? redactRideForDriver(activeRide) : null,
    pendingManualDailyRequest,
    nearbySosAlerts,
    riderHistory,
    paymentHistory,
    earningsAnalytics: computeDriverEarningsAnalytics(driver),
    demandZones: localizedDemandZones,
    broadcasts: broadcastsList.filter((b) => b.target === 'ALL' || b.target === 'DRIVERS'),
    supportChat: getDriverSupportThread(driver.id),
    whatsappBusinessNumber: whatsappRuntimeConfig.businessNumber,
    whatsappCloudActive: isWhatsAppCloudApiConfigured(),
  };
}

function isDriverKycSubmitted(driver: DriverProfile): boolean {
  return Boolean(
    driver.kycDocs.locked ||
      driver.kycStatus === 'APPROVED' ||
      (driver.kycDocs.selfieUploaded &&
        driver.kycDocs.aadhaar.trim() &&
        driver.kycDocs.licence.trim() &&
        driver.kycDocs.bankAccount.trim() &&
        driver.kycDocs.upiId.trim())
  );
}

const CANCELLATION_WINDOW_MS = 15 * 60 * 1000;
const recentCancellationEvents: Array<{
  rideId: string;
  riderName: string;
  areaName: string;
  timestamp: number;
}> = [];

const adminNotifications: AdminNotification[] = [];

// Seed initial pending KYC queue notification if pending Captains exist
(() => {
  const pendingCount = driversList.filter((d) => d.kycStatus === 'PENDING').length;
  if (pendingCount > 0) {
    adminNotifications.push({
      id: 'notif-kyc-queue-initial',
      category: 'KYC_PENDING',
      severity: pendingCount >= 5 ? 'critical' : 'warning',
      title: `${pendingCount} Pending KYC Approvals`,
      message: `${pendingCount} Captain applications are waiting in the KYC verification queue to activate their Driver IDs.`,
      createdAt: new Date(Date.now() - 1000 * 60 * 8).toISOString(),
      read: false,
      targetTab: 'kyc',
      metadata: { pendingKycCount: pendingCount },
    });
  }
})();

function computeCancellationStats() {
  const cutoff = Date.now() - CANCELLATION_WINDOW_MS;
  while (recentCancellationEvents.length > 0 && recentCancellationEvents[0].timestamp < cutoff) {
    recentCancellationEvents.shift();
  }
  const cancelledLast15m = recentCancellationEvents.length;
  const totalCancelled = ridesList.filter((r) => r.status === 'CANCELLED').length;
  const cancellationRatePct =
    ridesList.length > 0 ? Math.round((totalCancelled / ridesList.length) * 100) : 0;
  const spikeActive = cancelledLast15m >= 2 || cancellationRatePct >= 20;
  return {
    cancelledLast15m,
    totalCancelled,
    cancellationRatePct,
    spikeActive,
  };
}

function pushAdminNotification(
  input: Omit<AdminNotification, 'createdAt' | 'read'> & { id: string; createdAt?: string; read?: boolean }
): AdminNotification {
  const existing = adminNotifications.find((n) => n.id === input.id);
  if (existing) {
    return existing;
  }
  const notification: AdminNotification = {
    ...input,
    createdAt: input.createdAt ?? new Date().toISOString(),
    read: input.read ?? false,
  };
  adminNotifications.unshift(notification);
  if (adminNotifications.length > 60) {
    adminNotifications.length = 60;
  }
  broadcastEvent('admin_notification', { notification });
  return notification;
}

function resolveAdminNotificationsBy(predicate: (n: AdminNotification) => boolean) {
  let changed = false;
  for (const n of adminNotifications) {
    if (predicate(n) && (!n.resolved || !n.read)) {
      n.resolved = true;
      n.read = true;
      changed = true;
    }
  }
  return changed;
}

function getAdminState(): AdminPortalState {
  const pendingKycDrivers = driversList.filter((d) => d.kycStatus === 'PENDING');
  const unpaidDailyDrivers = driversList.filter((d) => !d.dailyFeePaid);
  const onlineNow = driversList.filter((d) => d.isOnline && d.accountStatus === 'ACTIVE').length + baselineMetrics.extraOnlineDrivers;
  const completedRides = ridesList.filter((r) => r.status === 'COMPLETED');
  const completedFareSum = completedRides.reduce((acc, r) => acc + r.fare, 0);
  const dailyPaidCount = driversList.filter((d) => d.dailyFeePaid).length + baselineMetrics.extraDailyPaid;
  const cancellationStats = computeCancellationStats();
  const unreadNotificationsCount = adminNotifications.filter((n) => !n.read).length;

  return {
    metrics: {
      totalDrivers: driversList.length + baselineMetrics.extraTotalDrivers,
      onlineDrivers: onlineNow,
      totalRides: ridesList.length + baselineMetrics.extraTotalRides,
      totalIncome: baselineMetrics.extraTotalIncome + Math.round(completedFareSum * 0.15),
      dailyPaidCount,
      dailyUnpaidCount: unpaidDailyDrivers.length + baselineMetrics.extraDailyUnpaid,
      dailyFeeRevenueToday: dailyPaidCount * 15,
      pendingKycCount: pendingKycDrivers.length,
    },
    fares: fareConfig,
    drivers: driversList.slice(0, 32),
    pendingKycDrivers,
    unpaidDailyDrivers,
    dailyFeePayments: dailyFeePaymentsList.slice(0, 20),
    manualDailyRequests: manualDailyRequestsList.slice(0, 20),
    activeRides: ridesList.filter((r) => ['PENDING_DRIVER', 'ACCEPTED', 'ARRIVED', 'IN_PROGRESS'].includes(r.status)),
    recentRides: ridesList.slice(0, 20),
    sosAlerts,
    complaints: complaintsList,
    userSupportThreads: getAllUserSupportThreads(),
    whatsappBusiness: getWhatsAppBusinessStatus(),
    whatsappMessages: whatsappMessagesLog.slice(0, 100),
    whatsappTrackedContacts: buildWhatsAppTrackedContacts(),
    broadcasts: broadcastsList,
    performanceAnalytics: computeAdminPerformanceAnalytics(),
    notifications: adminNotifications.slice(0, 40),
    unreadNotificationsCount,
    cancellationStats,
  };
}

// ---------- Express App Setup & Deny-by-Default Access Control ----------

const app = express();
app.use(
  express.json({
    verify: (req, _res, buf) => {
      (req as Request & { rawBody?: Buffer }).rawBody = buf;
    },
  })
);

function isPublicApiRequest(method: string, reqPath: string): boolean {
  const m = method.toUpperCase();
  if (m === 'GET' && reqPath === '/fares') return true;
  if (m === 'GET' && reqPath === '/location/reverse-geocode') return true;
  if (m === 'GET' && reqPath === '/location/ip-detect') return true;
  if (m === 'GET' && reqPath === '/auth/whatsapp-otp/status') return true;
  if (m === 'POST' && reqPath === '/auth/request-otp') return true;
  if (m === 'POST' && reqPath === '/auth/verify-otp') return true;
  if (m === 'POST' && reqPath === '/auth/user/register') return true;
  if (m === 'POST' && reqPath === '/auth/driver/register') return true;
  if (m === 'GET' && reqPath === '/auth/admin/status') return true;
  if (m === 'POST' && reqPath === '/auth/admin/claim') return true;
  if (m === 'POST' && reqPath === '/auth/admin/login') return true;
  if (m === 'POST' && reqPath === '/auth/google') return true;
  if ((m === 'GET' || m === 'POST') && /^\/webhooks\/[a-zA-Z0-9_-]{2,48}$/.test(reqPath)) {
    return true;
  }
  return false;
}

// Centralized Deny-by-Default Gate for ALL /api/* endpoints
app.use('/api', (req, res, next) => {
  const reqPath = req.path || '/';
  if (isPublicApiRequest(req.method, reqPath)) {
    next();
    return;
  }

  // SSE endpoint authenticates via single-use ticket query param or Bearer header
  if (req.method.toUpperCase() === 'GET' && reqPath === '/stream') {
    const bearerSession = getAuthSession(req);
    if (bearerSession) {
      (req as Request & { session?: SessionRecord }).session = bearerSession;
      next();
      return;
    }
    const ticketParam = typeof req.query?.ticket === 'string' ? req.query.ticket.trim() : '';
    const ticketRec = ticketParam ? consumeSseTicket(ticketParam) : null;
    if (!ticketRec) {
      res.status(401).json({ error: 'Valid authenticated SSE ticket required.' });
      return;
    }
    (req as Request & { sseIdentity?: SseClientIdentity }).sseIdentity = {
      role: ticketRec.role,
      subjectId: ticketRec.subjectId,
    };
    next();
    return;
  }

  // Cloud SQL API routes authenticate directly via Firebase ID Token middleware (requireFirebaseAuth)
  if (reqPath.startsWith('/sql/')) {
    void requireFirebaseAuth(req as FirebaseAuthRequest, res, next);
    return;
  }

  const session = getAuthSession(req);
  if (!session) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  (req as Request & { session?: SessionRecord }).session = session;

  if (reqPath.startsWith('/admin/') || reqPath === '/admin') {
    if (session.role !== 'admin') {
      res.status(403).json({ error: 'Forbidden: Admin role required.' });
      return;
    }
  } else if (reqPath.startsWith('/driver/') || reqPath === '/driver') {
    if (session.role !== 'driver') {
      res.status(403).json({ error: 'Forbidden: Captain role required.' });
      return;
    }
  } else if (reqPath.startsWith('/user/') || reqPath === '/user') {
    if (session.role !== 'user') {
      res.status(403).json({ error: 'Forbidden: Rider role required.' });
      return;
    }
  }

  next();
});

// Mint short-lived, single-use SSE stream ticket bound to authenticated role & subject
app.post('/api/auth/sse-ticket', requireAnySession(), (req, res) => {
  const session = (req as Request & { session?: SessionRecord }).session!;
  const ticket = createSseTicket(session);
  res.json({ ticket, expiresInMs: SSE_TICKET_TTL_MS });
});

app.post('/api/auth/logout', requireAnySession(), (req, res) => {
  const session = (req as Request & { session?: SessionRecord }).session!;
  sessions.delete(session.token);
  for (const [ticket, rec] of sseTickets.entries()) {
    if (rec.token === session.token) sseTickets.delete(ticket);
  }
  res.json({ ok: true });
});

// Authenticated SSE Stream for live dashboard updates (role & subject strictly server-derived)
app.get('/api/stream', (req, res) => {
  const session = (req as Request & { session?: SessionRecord }).session;
  const ticketIdentity = (req as Request & { sseIdentity?: SseClientIdentity }).sseIdentity;
  const clientIdentity: SseClientIdentity | null = session
    ? { role: session.role, subjectId: session.subjectId }
    : ticketIdentity ?? null;

  if (!clientIdentity) {
    res.status(401).json({ error: 'Authentication required for live stream.' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  sseClients.set(res, clientIdentity);
  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, role: clientIdentity.role })}\n\n`);
  req.on('close', () => {
    sseClients.delete(res);
  });
});

// Public Fare Summary
app.get('/api/fares', (_req, res) => {
  res.json(fareConfig);
});

// Meta WhatsApp Business Cloud API Webhook Verification (dynamic path configured by Admin)
app.get('/api/webhooks/:slug', (req, res) => {
  const requestedPath = `/api/webhooks/${String(req.params.slug || '').trim()}`;
  if (requestedPath !== whatsappRuntimeConfig.webhookPath) {
    res.status(404).send('Webhook endpoint path is not active.');
    return;
  }
  if (!whatsappRuntimeConfig.webhookEnabled) {
    res.status(503).send('WhatsApp webhook is currently paused by Admin.');
    return;
  }
  const mode = req.query?.['hub.mode'];
  const token = typeof req.query?.['hub.verify_token'] === 'string' ? req.query['hub.verify_token'] : '';
  const challenge = typeof req.query?.['hub.challenge'] === 'string' ? req.query['hub.challenge'] : '';
  const expectedVerifyToken = whatsappRuntimeConfig.verifyToken.trim();

  if (!expectedVerifyToken) {
    res.status(503).send('WHATSAPP_VERIFY_TOKEN is not configured.');
    return;
  }
  if (mode === 'subscribe' && verifySecretString(token, expectedVerifyToken)) {
    whatsappRuntimeConfig.lastWebhookVerifyAt = new Date().toISOString();
    broadcastEvent('state_update');
    res.status(200).send(challenge);
    return;
  }
  res.status(403).send('Verification failed.');
});

// Meta WhatsApp Business Cloud API Inbound Webhook Receiver (dynamic path configured by Admin)
app.post('/api/webhooks/:slug', async (req, res) => {
  const requestedPath = `/api/webhooks/${String(req.params.slug || '').trim()}`;
  if (requestedPath !== whatsappRuntimeConfig.webhookPath) {
    res.status(404).json({ error: 'Webhook endpoint path is not active.' });
    return;
  }
  if (!whatsappRuntimeConfig.webhookEnabled) {
    res.status(503).json({ error: 'WhatsApp webhook is currently paused by Admin.' });
    return;
  }

  const appSecret = whatsappRuntimeConfig.appSecret.trim();
  if (whatsappRuntimeConfig.requireWebhookSignature && !appSecret) {
    res.status(503).json({ error: 'Webhook HMAC verification is required, but Meta App Secret is not set.' });
    return;
  }
  if (appSecret) {
    const signatureHeader = typeof req.headers['x-hub-signature-256'] === 'string'
      ? req.headers['x-hub-signature-256']
      : '';
    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
    if (!signatureHeader.startsWith('sha256=') || !rawBody) {
      res.status(401).json({ error: 'Missing webhook signature.' });
      return;
    }
    const expectedSig = `sha256=${crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
    if (!verifySecretString(signatureHeader, expectedSig)) {
      res.status(401).json({ error: 'Invalid webhook signature.' });
      return;
    }
  }

  const subscribedFields = new Set(whatsappRuntimeConfig.webhookFields);
  const entries = Array.isArray(req.body?.entry) ? req.body.entry : [];
  let processed = 0;
  let statusesUpdated = 0;

  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      const value = change?.value;
      const contacts = Array.isArray(value?.contacts) ? value.contacts : [];
      const messages = subscribedFields.has('messages') && Array.isArray(value?.messages) ? value.messages : [];
      const statuses = subscribedFields.has('statuses') && Array.isArray(value?.statuses) ? value.statuses : [];

      for (const st of statuses) {
        const wamid = typeof st?.id === 'string' ? st.id.trim() : '';
        const statusVal = typeof st?.status === 'string' ? st.status.trim().toLowerCase() : '';
        if (!wamid || !['sent', 'delivered', 'read', 'failed'].includes(statusVal)) continue;
        const targetMsg = whatsappMessagesLog.find((m) => m.wamid === wamid);
        if (targetMsg) {
          targetMsg.metaStatus = statusVal as WhatsAppMessageRecord['metaStatus'];
          if (statusVal === 'failed') {
            targetMsg.deliveryStatus = 'FAILED';
          }
          statusesUpdated++;
        }
      }

      for (const msg of messages) {
        const fromRaw = typeof msg?.from === 'string' ? msg.from.trim() : '';
        const textBody =
          typeof msg?.text?.body === 'string'
            ? msg.text.body.trim().slice(0, 800)
            : typeof msg?.button?.text === 'string'
              ? msg.button.text.trim().slice(0, 800)
              : '';
        if (!fromRaw || !textBody) continue;

        const fromNorm = normalizePhoneLast10(fromRaw);
        const waId = typeof msg?.id === 'string' ? msg.id : undefined;
        const contactProfileName =
          contacts.find((c: { wa_id?: string; profile?: { name?: string } }) => c?.wa_id === fromRaw)?.profile?.name ||
          `WhatsApp ${fromRaw}`;
        const formattedPhone = fromRaw.startsWith('+') ? fromRaw : `+${fromRaw}`;
        const nowIso = new Date().toISOString();

        const matchedDriver = fromNorm.length >= 6
          ? driversList.find((d) => normalizePhoneLast10(d.phone) === fromNorm)
          : undefined;
        const matchedUser = !matchedDriver && fromNorm.length >= 6
          ? usersList.find((u) => normalizePhoneLast10(u.phone) === fromNorm)
          : undefined;

        if (matchedDriver) {
          const driverThread = getDriverSupportThread(matchedDriver.id);
          driverThread.push({
            id: `wa-drv-${Date.now()}-${processed}`,
            senderRole: 'driver',
            senderName: matchedDriver.name,
            type: 'text',
            text: textBody,
            channel: 'whatsapp',
            whatsappStatus: 'RECEIVED',
            timestamp: nowIso,
          });
          whatsappMessagesLog.unshift({
            id: `wa-in-${Date.now()}-${processed}`,
            wamid: waId,
            direction: 'INBOUND',
            partyRole: 'driver',
            partyId: matchedDriver.id,
            partyName: matchedDriver.name,
            phone: matchedDriver.phone,
            category: 'SUPPORT_247',
            text: textBody,
            deliveryStatus: 'RECEIVED',
            source: 'whatsapp_webhook',
            timestamp: nowIso,
          });
          pushAdminNotification({
            id: `notif-wa-drv-${Date.now()}-${processed}`,
            category: 'SYSTEM',
            severity: 'warning',
            title: `WhatsApp 24/7 Captain: ${matchedDriver.name}`,
            message: `${matchedDriver.vehiclePlate} (${matchedDriver.phone}) · "${textBody.slice(0, 120)}"`,
            targetTab: 'whatsapp',
            driverId: matchedDriver.id,
          });
          if (whatsappRuntimeConfig.autoSyncDriverSupport && whatsappRuntimeConfig.webhookAutoReplyEnabled) {
            const drvReply = whatsappRuntimeConfig.webhookDriverAutoReplyText
              .replace(/\{name\}/g, matchedDriver.name)
              .replace(/\{plate\}/g, matchedDriver.vehiclePlate);
            await sendWhatsAppCloudMessage({
              toPhone: matchedDriver.phone,
              text: drvReply,
              partyRole: 'driver',
              partyId: matchedDriver.id,
              partyName: matchedDriver.name,
              category: 'SUPPORT_247',
              source: 'in_app_sync',
            });
          }
          processed++;
        } else {
          if (matchedUser) {
            const userThread = getUserSupportThread(matchedUser.id);
            userThread.push({
              id: `wa-usr-${Date.now()}-${processed}`,
              senderRole: 'user',
              senderName: matchedUser.name,
              type: 'text',
              text: textBody,
              channel: 'whatsapp',
              whatsappStatus: 'RECEIVED',
              timestamp: nowIso,
            });
          }
          whatsappMessagesLog.unshift({
            id: `wa-in-${Date.now()}-${processed}`,
            wamid: waId,
            direction: 'INBOUND',
            partyRole: matchedUser ? 'user' : 'unknown',
            partyId: matchedUser?.id,
            partyName: matchedUser ? matchedUser.name : contactProfileName,
            phone: matchedUser ? matchedUser.phone : formattedPhone,
            category: 'SUPPORT_247',
            text: textBody,
            deliveryStatus: 'RECEIVED',
            source: 'whatsapp_webhook',
            timestamp: nowIso,
          });
          pushAdminNotification({
            id: `notif-wa-usr-${Date.now()}-${processed}`,
            category: 'SYSTEM',
            severity: 'warning',
            title: `WhatsApp 24/7 Customer: ${matchedUser ? matchedUser.name : contactProfileName}`,
            message: `${matchedUser ? matchedUser.phone : formattedPhone} · "${textBody.slice(0, 120)}"`,
            targetTab: 'whatsapp',
          });
          if (whatsappRuntimeConfig.autoSyncCustomerSupport && whatsappRuntimeConfig.webhookAutoReplyEnabled) {
            const custName = matchedUser ? matchedUser.name : contactProfileName;
            const custReply = whatsappRuntimeConfig.webhookCustomerAutoReplyText.replace(/\{name\}/g, custName);
            await sendWhatsAppCloudMessage({
              toPhone: matchedUser ? matchedUser.phone : formattedPhone,
              text: custReply,
              partyRole: matchedUser ? 'user' : 'unknown',
              partyId: matchedUser?.id,
              partyName: custName,
              category: 'SUPPORT_247',
              source: 'in_app_sync',
            });
          }
          processed++;
        }
      }
    }
  }

  if (whatsappMessagesLog.length > 300) {
    whatsappMessagesLog.length = 300;
  }
  whatsappRuntimeConfig.lastWebhookEventAt = new Date().toISOString();
  if (processed > 0 || statusesUpdated > 0) {
    broadcastEvent('state_update');
  }
  res.json({ received: true, processed, statusesUpdated });
});

// Shared Server-side Reverse Geocoding helper (Google Geocoding API v4 + India Hub fallback)
async function reverseGeocodePosition(
  lat: number,
  lng: number,
  lang: 'en' | 'hi'
): Promise<{
  lat: number;
  lng: number;
  areaName: string;
  city: string;
  state: string;
  formattedAddress: string;
  source: 'google_geocoding' | 'india_hubs';
  quotaExceeded?: boolean;
}> {
  const nearest = findNearestIndiaArea(lat, lng);
  const mapsApiKey = process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY || '';

  if (mapsApiKey) {
    try {
      const url = new URL('https://geocode.googleapis.com/v4/geocode/location');
      url.searchParams.set('location.latitude', String(lat));
      url.searchParams.set('location.longitude', String(lng));
      url.searchParams.set('languageCode', lang);

      const gRes = await fetch(url.toString(), {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': mapsApiKey,
          'X-Goog-FieldMask': 'results.placeId,results.formattedAddress,results.addressComponents',
          'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
        },
        signal: AbortSignal.timeout(3500),
      });

      if (gRes.status === 429) {
        return {
          lat,
          lng,
          areaName: nearest.areaName,
          city: nearest.city,
          state: nearest.state,
          formattedAddress: nearest.areaName,
          source: 'india_hubs',
          quotaExceeded: true,
        };
      }

      if (gRes.ok) {
        const gData = (await gRes.json()) as {
          results?: Array<{
            formattedAddress?: string;
            addressComponents?: Array<{
              longText?: string;
              shortText?: string;
              types?: string[];
            }>;
          }>;
        };
        const first = gData.results?.[0];
        if (first) {
          const comps = first.addressComponents ?? [];
          const pickComp = (types: string[]) =>
            comps.find((c) => c.types?.some((ct) => types.includes(ct)))?.longText;
          const sublocality = pickComp(['sublocality_level_1', 'sublocality', 'neighborhood']);
          const locality = pickComp(['locality', 'administrative_area_level_2']);
          const adminState = pickComp(['administrative_area_level_1']);
          const parts = [sublocality, locality || adminState].filter(Boolean);
          const resolvedArea =
            parts.length > 0
              ? parts.join(', ').slice(0, 60)
              : first.formattedAddress
                ? first.formattedAddress.split(',').slice(0, 2).join(',').trim().slice(0, 60)
                : nearest.areaName;

          return {
            lat,
            lng,
            areaName: resolvedArea,
            city: locality || nearest.city,
            state: adminState || nearest.state,
            formattedAddress: first.formattedAddress || resolvedArea,
            source: 'google_geocoding',
          };
        }
      }
    } catch {
      // Fall back cleanly to India hub matcher below
    }
  }

  return {
    lat,
    lng,
    areaName: nearest.areaName,
    city: nearest.city,
    state: nearest.state,
    formattedAddress: nearest.areaName,
    source: 'india_hubs',
  };
}

function isPrivateOrLocalIp(ip: string): boolean {
  if (!ip) return true;
  if (ip === '127.0.0.1' || ip === '::1' || ip === 'localhost') return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.') || ip.startsWith('169.254.')) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return true;
  if (ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80:')) return true;
  return false;
}

// Server-side Reverse Geocoding (CORS-safe Google Geocoding API v4 + India Hub fallback)
app.get('/api/location/reverse-geocode', async (req, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  const lang = req.query.lang === 'hi' ? 'hi' : 'en';

  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    res.status(400).json({ error: 'Valid lat and lng coordinates are required.' });
    return;
  }

  const resolved = await reverseGeocodePosition(lat, lng, lang);
  res.json(resolved);
});

function extractClientPublicIp(req: Request): string {
  const rawCandidates: string[] = [];
  const pushHeader = (val: string | string[] | undefined) => {
    if (!val) return;
    const str = Array.isArray(val) ? val.join(',') : val;
    for (const part of str.split(',')) {
      const cleaned = part.replace(/^::ffff:/, '').replace(/^"|"$/g, '').trim();
      if (cleaned) rawCandidates.push(cleaned);
    }
  };

  pushHeader(req.headers['cf-connecting-ip']);
  pushHeader(req.headers['true-client-ip']);
  pushHeader(req.headers['x-real-ip']);
  pushHeader(req.headers['x-client-ip']);
  pushHeader(req.headers['x-forwarded-for']);

  const forwardedHeader = req.headers.forwarded;
  if (typeof forwardedHeader === 'string') {
    const matches = forwardedHeader.matchAll(/for=(?:"?\[?)([^;\s,"\]]+)/gi);
    for (const m of matches) {
      if (m[1]) rawCandidates.push(m[1].replace(/^::ffff:/, '').trim());
    }
  }

  const remoteIp = (req.socket.remoteAddress || '').replace(/^::ffff:/, '').trim();
  if (remoteIp) rawCandidates.push(remoteIp);

  return rawCandidates.find((ip) => net.isIP(ip) !== 0 && !isPrivateOrLocalIp(ip)) || '';
}

// Server-side IP Location Fallback (only when client is in India and browser GPS is blocked/unavailable)
app.get('/api/location/ip-detect', async (req, res) => {
  const lang = req.query.lang === 'hi' ? 'hi' : 'en';
  const publicIp = extractClientPublicIp(req);

  if (!publicIp) {
    res.json({ ok: false, reason: 'unavailable' });
    return;
  }

  let detected: { lat: number; lng: number; city?: string; region?: string } | null = null;

  try {
    const ipRes = await fetch(`https://ipwho.is/${encodeURIComponent(publicIp)}`, {
      signal: AbortSignal.timeout(2500),
    });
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
        detected = { lat, lng, city: data.city, region: data.region };
      }
    }
  } catch {
    // Try secondary provider below
  }

  if (!detected) {
    try {
      const geoJsRes = await fetch(`https://get.geojs.io/v1/ip/geo/${encodeURIComponent(publicIp)}.json`, {
        signal: AbortSignal.timeout(2500),
      });
      if (geoJsRes.ok) {
        const gData = (await geoJsRes.json()) as {
          country_code?: string;
          region?: string;
          city?: string;
          latitude?: string | number;
          longitude?: string | number;
        };
        const lat = Number(gData.latitude);
        const lng = Number(gData.longitude);
        if (
          gData.country_code === 'IN' &&
          Number.isFinite(lat) &&
          Number.isFinite(lng) &&
          lat >= 6 &&
          lat <= 38 &&
          lng >= 68 &&
          lng <= 98
        ) {
          detected = { lat, lng, city: gData.city, region: gData.region };
        }
      }
    } catch {
      // Ignore secondary IP lookup failure
    }
  }

  if (!detected) {
    res.json({ ok: false, reason: 'unavailable' });
    return;
  }

  const geo = await reverseGeocodePosition(detected.lat, detected.lng, lang);
  const ipArea =
    detected.city && detected.region && !geo.areaName.toLowerCase().includes(detected.city.toLowerCase())
      ? `${detected.city}, ${detected.region}`
      : geo.areaName;

  res.json({
    ok: true,
    lat: detected.lat,
    lng: detected.lng,
    areaName: ipArea.slice(0, 60),
    city: detected.city || geo.city,
    state: detected.region || geo.state,
    source: 'ip',
    quotaExceeded: geo.quotaExceeded,
  });
});

// ---------- Authentication Routes ----------

app.get('/api/auth/whatsapp-otp/status', (_req, res) => {
  res.json({
    otpEnabled: whatsappRuntimeConfig.otpEnabled,
    requireRegistrationOtp: whatsappRuntimeConfig.requireRegistrationOtp,
    adminDemoOtpEnabled: whatsappRuntimeConfig.adminDemoOtpEnabled,
    otpCodeLength: whatsappRuntimeConfig.otpCodeLength,
    otpExpiryMinutes: whatsappRuntimeConfig.otpExpiryMinutes,
    cloudApiConnected: isWhatsAppCloudApiConfigured(),
    emailOtpEnabled: true,
    emailDeliveryConfigured: isEmailDeliveryConfigured(),
    googleSignInEnabled: Boolean(FIREBASE_PROJECT_ID || (process.env.GOOGLE_CLIENT_ID || '').trim()),
    firebaseEnabled: Boolean(FIREBASE_PROJECT_ID),
    businessNumber: whatsappRuntimeConfig.businessNumber,
    adminPhoneConfigured: Boolean(whatsappRuntimeConfig.adminWhatsAppPhone.trim()),
    adminEmailConfigured: Boolean(whatsappRuntimeConfig.adminOtpEmail.trim()),
    templateConfigured: Boolean(whatsappRuntimeConfig.otpTemplateName.trim()),
  });
});

app.post('/api/auth/request-otp', async (req, res) => {
  const identifier = typeof req.body?.identifier === 'string' ? req.body.identifier.trim() : '';
  const rawRole = req.body?.role;
  if (rawRole !== undefined && rawRole !== 'user' && rawRole !== 'driver' && rawRole !== 'admin') {
    res.status(400).json({ error: 'Invalid role selected.' });
    return;
  }
  const roleHint = rawRole as PortalRole | undefined;
  const rawChannel = req.body?.channel;
  if (rawChannel !== undefined && rawChannel !== 'whatsapp' && rawChannel !== 'email') {
    res.status(400).json({ error: 'Invalid verification channel. Use whatsapp or email.' });
    return;
  }
  const channel: 'whatsapp' | 'email' = rawChannel === 'email' ? 'email' : 'whatsapp';
  const purpose =
    req.body?.purpose === 'register_user' || req.body?.purpose === 'register_driver'
      ? (req.body.purpose as 'register_user' | 'register_driver')
      : 'login';
  const adminBootstrapPhone = typeof req.body?.whatsappPhone === 'string' ? req.body.whatsappPhone.trim() : '';
  const adminBootstrapEmail = typeof req.body?.otpEmail === 'string' ? req.body.otpEmail.trim() : '';
  if (!identifier || identifier.length < 4) {
    res.status(400).json({ error: channel === 'email' ? 'Valid email address is required.' : 'Valid phone or email is required.' });
    return;
  }

  const configuredAdminEmailNorm = whatsappRuntimeConfig.adminOtpEmail.trim().toLowerCase();
  const isAdminIdentifier =
    purpose === 'login' &&
    (identifier.toLowerCase() === 'admin@yatra' ||
      (Boolean(configuredAdminEmailNorm) && identifier.toLowerCase() === configuredAdminEmailNorm));
  if (isAdminIdentifier && roleHint && roleHint !== 'admin') {
    res.status(403).json({ error: 'Admin identifier requires Admin Console portal.' });
    return;
  }
  if (!isAdminIdentifier && roleHint === 'admin') {
    res.status(400).json({ error: 'Use admin@yatra for Admin Console sign-in.' });
    return;
  }
  const useDemoOtp = req.body?.useDemoOtp === true;
  if (useDemoOtp && !isAdminIdentifier) {
    res.status(400).json({ error: 'Demo OTP mode is only available for Admin Console login.' });
    return;
  }
  if (useDemoOtp && !whatsappRuntimeConfig.adminDemoOtpEnabled) {
    res.status(403).json({ error: 'Admin Demo OTP login is disabled by Admin settings. Use WhatsApp OTP.' });
    return;
  }

  const loginRole: 'user' | 'driver' = roleHint === 'driver' ? 'driver' : 'user';
  const now = Date.now();
  const otpLength = whatsappRuntimeConfig.otpCodeLength;
  const expiryMinutes = whatsappRuntimeConfig.otpExpiryMinutes;
  const minVal = otpLength === 6 ? 100000 : 1000;
  const maxVal = otpLength === 6 ? 999999 : 9999;

  if (channel === 'email') {
    if (isAdminIdentifier) {
      const configuredAdminEmail = whatsappRuntimeConfig.adminOtpEmail.trim();
      const targetEmailRaw = configuredAdminEmail || adminBootstrapEmail;
      if (!isValidEmailAddress(targetEmailRaw)) {
        res.status(400).json({
          error: 'Enter a valid Admin email address to receive the verification code.',
        });
        return;
      }
      const normalizedAdminEmail = normalizeEmail(targetEmailRaw);
      const adminRateKey = 'email:login:admin@yatra';
      const windowTimestamps = (otpRateWindow.get(adminRateKey) ?? []).filter((ts) => now - ts < 5 * 60 * 1000);
      if (windowTimestamps.length >= 6) {
        res.status(429).json({ error: 'Too many verification code requests. Please wait a few minutes before retrying.' });
        return;
      }
      windowTimestamps.push(now);
      otpRateWindow.set(adminRateKey, windowTimestamps);

      const code = String(crypto.randomInt(minVal, maxVal + 1));
      let deliveryStatus: 'SENT_EMAIL_API' | 'QUEUED_LOCAL_RELAY' = 'QUEUED_LOCAL_RELAY';
      let cloudFallbackNotice: string | undefined;

      const emailResult = await sendEmailOtpCode({
        toEmail: normalizedAdminEmail,
        code,
        expiryMinutes,
        purpose: 'login',
        partyName: 'YATRA Admin',
      });
      if (emailResult.deliveryStatus === 'FAILED') {
        if (whatsappRuntimeConfig.adminDemoOtpEnabled) {
          deliveryStatus = 'QUEUED_LOCAL_RELAY';
          cloudFallbackNotice =
            'Email delivery failed — switched to Admin Demo OTP fallback so you can sign in and inspect settings.';
        } else {
          res.status(502).json({
            error: emailResult.errorDetail
              ? `Could not deliver Admin email code: ${emailResult.errorDetail}`
              : 'Could not deliver Admin verification email.',
          });
          return;
        }
      } else {
        deliveryStatus = emailResult.deliveryStatus;
      }

      otpStore.set('login:admin:admin@yatra', {
        code,
        expiresAt: now + expiryMinutes * 60 * 1000,
        attemptsLeft: 5,
        channel: 'email',
        targetEmail: normalizedAdminEmail,
        createdAt: now,
      });

      const isRelayPreview = deliveryStatus === 'QUEUED_LOCAL_RELAY';
      const exposeDemoOtp = isRelayPreview && (!isEmailDeliveryConfigured() || Boolean(cloudFallbackNotice));
      res.json({
        sent: true,
        channel: 'email',
        purpose: 'login',
        deliveryStatus,
        otpLength,
        expiryMinutes,
        maskedTarget: maskEmail(normalizedAdminEmail),
        relayPreview: isRelayPreview,
        demoOtpFallback: Boolean(cloudFallbackNotice),
        ...(cloudFallbackNotice ? { cloudFallbackNotice } : {}),
        ...(exposeDemoOtp ? { demoOtp: code } : {}),
      });
      return;
    }

    if (!isValidEmailAddress(identifier)) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    const normalizedEmail = normalizeEmail(identifier);
    let matchedDriver: DriverProfile | undefined;
    let matchedUser: UserProfile | undefined;

    if (purpose === 'register_user') {
      const existingUser = usersList.find((u) => normalizeEmail(u.email || '') === normalizedEmail);
      if (existingUser) {
        res.status(409).json({
          error: 'Email address already registered. Switch to Rider Login with Email Code.',
        });
        return;
      }
    } else if (purpose === 'register_driver') {
      const existingDriver = driversList.find((d) => normalizeEmail(d.email || '') === normalizedEmail);
      if (existingDriver) {
        res.status(409).json({
          error: 'Email address already registered. Switch to Captain Login with Email Code.',
        });
        return;
      }
    } else if (loginRole === 'driver') {
      matchedDriver = driversList.find((d) => normalizeEmail(d.email || '') === normalizedEmail);
      if (!matchedDriver) {
        res.status(404).json({
          error: 'No Captain account found for this email address. Complete Captain Registration first.',
        });
        return;
      }
    } else {
      matchedUser = usersList.find((u) => normalizeEmail(u.email || '') === normalizedEmail);
      if (!matchedUser) {
        res.status(404).json({
          error: 'No Rider account found for this email address. Complete Rider Registration first.',
        });
        return;
      }
    }

    const rateKey = `email:${purpose}:${loginRole}:${normalizedEmail}`;
    const windowTimestamps = (otpRateWindow.get(rateKey) ?? []).filter((ts) => now - ts < 5 * 60 * 1000);
    if (windowTimestamps.length >= 6) {
      res.status(429).json({ error: 'Too many verification code requests. Please wait a few minutes before retrying.' });
      return;
    }
    windowTimestamps.push(now);
    otpRateWindow.set(rateKey, windowTimestamps);

    const code = String(crypto.randomInt(minVal, maxVal + 1));
    const partyName =
      matchedDriver?.name ??
      matchedUser?.name ??
      (purpose === 'register_driver'
        ? 'New Captain'
        : purpose === 'register_user'
          ? 'New Rider'
          : 'YATRA Member');

    const emailResult = await sendEmailOtpCode({
      toEmail: normalizedEmail,
      code,
      expiryMinutes,
      purpose,
      partyName,
    });
    if (emailResult.deliveryStatus === 'FAILED') {
      res.status(502).json({
        error: emailResult.errorDetail
          ? `Could not deliver email code: ${emailResult.errorDetail}`
          : 'Could not deliver verification email. Please try again.',
      });
      return;
    }

    const otpKey =
      purpose === 'login'
        ? `email:login:${loginRole}:${normalizedEmail}`
        : `email:reg:${purpose}:${normalizedEmail}`;

    otpStore.set(otpKey, {
      code,
      expiresAt: now + expiryMinutes * 60 * 1000,
      attemptsLeft: 5,
      channel: 'email',
      createdAt: now,
    });

    const isRelayPreview = emailResult.deliveryStatus === 'QUEUED_LOCAL_RELAY';
    const exposeDemoOtp = isRelayPreview && !isEmailDeliveryConfigured();
    res.json({
      sent: true,
      channel: 'email',
      purpose,
      deliveryStatus: emailResult.deliveryStatus,
      otpLength,
      expiryMinutes,
      maskedTarget: maskEmail(normalizedEmail),
      relayPreview: isRelayPreview,
      ...(exposeDemoOtp ? { demoOtp: code } : {}),
    });
    return;
  }

  const configuredAdminWa = whatsappRuntimeConfig.adminWhatsAppPhone.trim();

  // If Admin WhatsApp phone is already configured, strictly lock Admin OTP delivery to it;
  // only accept a bootstrap WhatsApp number when none has been configured yet.
  // In explicit Demo OTP mode for Admin, allow fallback to configured business number so Admin can always sign in.
  const targetPhone = isAdminIdentifier
    ? (configuredAdminWa || adminBootstrapPhone || (useDemoOtp ? whatsappRuntimeConfig.businessNumber || '+91 98300 00112' : ''))
    : identifier;
  const phoneDigits = normalizePhoneLast10(targetPhone);
  if (phoneDigits.length < 10) {
    res.status(400).json({
      error: isAdminIdentifier
        ? 'Enter a valid 10-digit WhatsApp mobile number to receive Admin login OTP.'
        : 'Enter a valid 10-digit WhatsApp mobile number.',
    });
    return;
  }

  let matchedDriver: DriverProfile | undefined;
  let matchedUser: UserProfile | undefined;

  if (purpose === 'register_user') {
    const existingUser = usersList.find((u) => normalizePhoneLast10(u.phone) === phoneDigits);
    if (existingUser) {
      res.status(409).json({
        error: 'Mobile number already registered. Switch to Rider Login with WhatsApp OTP.',
      });
      return;
    }
  } else if (purpose === 'register_driver') {
    const existingDriver = driversList.find((d) => normalizePhoneLast10(d.phone) === phoneDigits);
    if (existingDriver) {
      res.status(409).json({
        error: 'Mobile number already registered. Switch to Captain Login with WhatsApp OTP.',
      });
      return;
    }
  } else if (!isAdminIdentifier) {
    if (loginRole === 'driver') {
      matchedDriver = driversList.find((d) => normalizePhoneLast10(d.phone) === phoneDigits);
      if (!matchedDriver) {
        res.status(404).json({
          error: 'No Captain account found for this mobile number. Complete Captain Registration first.',
        });
        return;
      }
    } else {
      matchedUser = usersList.find((u) => normalizePhoneLast10(u.phone) === phoneDigits);
      if (!matchedUser) {
        res.status(404).json({
          error: 'No Rider account found for this mobile number. Complete Rider Registration first.',
        });
        return;
      }
    }
  }

  const rateKey = `${purpose}:${isAdminIdentifier ? 'admin@yatra' : `${loginRole}:${phoneDigits}`}`;
  const windowTimestamps = (otpRateWindow.get(rateKey) ?? []).filter((ts) => now - ts < 5 * 60 * 1000);
  if (windowTimestamps.length >= 6) {
    res.status(429).json({ error: 'Too many OTP requests. Please wait a few minutes before retrying.' });
    return;
  }
  windowTimestamps.push(now);
  otpRateWindow.set(rateKey, windowTimestamps);

  const code = String(crypto.randomInt(minVal, maxVal + 1));

  let deliveryStatus: WhatsAppMessageRecord['deliveryStatus'] = 'QUEUED_LOCAL_RELAY';
  let cloudFallbackNotice: string | undefined;

  if (useDemoOtp && isAdminIdentifier) {
    const maskedPreview = '*'.repeat(code.length);
    whatsappMessagesLog.unshift({
      id: `wa-otp-${Date.now()}-${crypto.randomInt(100, 999)}`,
      direction: 'OUTBOUND',
      partyRole: 'unknown',
      partyName: 'YATRA Admin (Demo OTP)',
      phone: targetPhone,
      category: 'OTP_LOGIN',
      text: `Admin Demo OTP (${maskedPreview}) issued for Admin Console sign-in · expires in ${expiryMinutes}m.`,
      deliveryStatus: 'QUEUED_LOCAL_RELAY',
      source: 'in_app_sync',
      timestamp: new Date().toISOString(),
    });
    if (whatsappMessagesLog.length > 300) {
      whatsappMessagesLog.length = 300;
    }
  } else {
    const waRecord = await sendWhatsAppOtpMessage({
      toPhone: targetPhone,
      code,
      expiryMinutes,
      partyRole:
        purpose === 'register_driver'
          ? 'driver'
          : purpose === 'register_user'
            ? 'user'
            : matchedDriver
              ? 'driver'
              : matchedUser
                ? 'user'
                : 'unknown',
      partyId: matchedDriver?.id ?? matchedUser?.id,
      partyName:
        matchedDriver?.name ??
        matchedUser?.name ??
        (purpose === 'register_driver'
          ? 'New Captain Registration'
          : purpose === 'register_user'
            ? 'New Rider Registration'
            : isAdminIdentifier
              ? 'YATRA Admin'
              : 'YATRA Login User'),
      source: 'in_app_sync',
    });

    if (waRecord.deliveryStatus === 'FAILED') {
      if (isAdminIdentifier && whatsappRuntimeConfig.adminDemoOtpEnabled) {
        deliveryStatus = 'QUEUED_LOCAL_RELAY';
        cloudFallbackNotice =
          'WhatsApp Cloud API delivery failed — switched to Admin Demo OTP fallback so you can sign in and inspect API settings.';
      } else {
        res.status(502).json({
          error: waRecord.errorDetail
            ? `WhatsApp Cloud API could not deliver the OTP: ${waRecord.errorDetail}`
            : 'WhatsApp Cloud API could not deliver the OTP. Check your Meta token or template.',
        });
        return;
      }
    } else {
      deliveryStatus = waRecord.deliveryStatus;
    }
  }

  const otpKey =
    purpose === 'login'
      ? (isAdminIdentifier ? 'login:admin:admin@yatra' : `login:${loginRole}:${phoneDigits}`)
      : `reg:${purpose}:${phoneDigits}`;

  otpStore.set(otpKey, {
    code,
    expiresAt: now + expiryMinutes * 60 * 1000,
    attemptsLeft: 5,
    channel: 'whatsapp',
    createdAt: now,
  });
  broadcastEvent('state_update');

  const isRelayPreview = deliveryStatus === 'QUEUED_LOCAL_RELAY';
  const exposeDemoOtp =
    isRelayPreview && (!isWhatsAppCloudApiConfigured() || (isAdminIdentifier && (useDemoOtp || Boolean(cloudFallbackNotice))));
  res.json({
    sent: true,
    channel: 'whatsapp',
    purpose,
    deliveryStatus,
    otpLength,
    expiryMinutes,
    maskedTarget: maskPhoneNumber(targetPhone),
    businessNumber: whatsappRuntimeConfig.businessNumber,
    relayPreview: isRelayPreview,
    demoOtpFallback: Boolean(useDemoOtp || cloudFallbackNotice),
    ...(cloudFallbackNotice ? { cloudFallbackNotice } : {}),
    ...(exposeDemoOtp ? { demoOtp: code } : {}),
  });
});

app.post('/api/auth/verify-otp', (req, res) => {
  const role = req.body?.role as PortalRole;
  const identifier = typeof req.body?.identifier === 'string' ? req.body.identifier.trim() : '';
  const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';
  const rawChannel = req.body?.channel;

  if (role !== 'user' && role !== 'driver') {
    res.status(400).json({ error: 'Invalid role for OTP sign-in.' });
    return;
  }
  if (rawChannel !== undefined && rawChannel !== 'whatsapp' && rawChannel !== 'email') {
    res.status(400).json({ error: 'Invalid verification channel.' });
    return;
  }
  const channel: 'whatsapp' | 'email' = rawChannel === 'email' ? 'email' : 'whatsapp';

  const reqLat = Number(req.body?.lat);
  const reqLng = Number(req.body?.lng);
  const reqArea = typeof req.body?.areaName === 'string' ? req.body.areaName.trim() : '';
  const hasDetectedCoords =
    Number.isFinite(reqLat) && Number.isFinite(reqLng) && Math.abs(reqLat) <= 90 && Math.abs(reqLng) <= 180;

  if (channel === 'email') {
    if (!isValidEmailAddress(identifier)) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    const normalizedEmail = normalizeEmail(identifier);
    const otpKey = `email:login:${role}:${normalizedEmail}`;
    const record = otpStore.get(otpKey);
    if (!record || record.channel !== 'email' || record.expiresAt < Date.now()) {
      otpStore.delete(otpKey);
      res.status(401).json({ error: 'Invalid or expired email verification code.' });
      return;
    }
    if (!verifySecretString(otp, record.code)) {
      record.attemptsLeft -= 1;
      if (record.attemptsLeft <= 0) {
        otpStore.delete(otpKey);
      }
      res.status(401).json({ error: 'Invalid or expired email verification code.' });
      return;
    }

    if (role === 'user') {
      const user = usersList.find((u) => normalizeEmail(u.email || '') === normalizedEmail);
      if (!user) {
        otpStore.delete(otpKey);
        res.status(404).json({ error: 'No Rider account registered for this email address.' });
        return;
      }
      otpStore.delete(otpKey);
      if (hasDetectedCoords && reqArea) {
        user.homeLocation = { lat: reqLat, lng: reqLng, label: reqArea.slice(0, 80) };
        if (computeDistanceKm(user.homeLocation, user.officeLocation) > 60) {
          user.officeLocation = {
            lat: reqLat + 0.015,
            lng: reqLng + 0.02,
            label: `Work Hub · ${reqArea.split(',')[0].trim()}`.slice(0, 80),
          };
        }
      }
      const token = createSessionToken('user', user.id, user.name);
      res.json({ token, role: 'user', name: user.name });
      return;
    }

    const captain = driversList.find((d) => normalizeEmail(d.email || '') === normalizedEmail);
    if (!captain) {
      otpStore.delete(otpKey);
      res.status(404).json({ error: 'No Captain account registered for this email address.' });
      return;
    }
    otpStore.delete(otpKey);
    if (hasDetectedCoords) {
      captain.currentPos = { lat: reqLat, lng: reqLng };
    }
    if (reqArea) {
      captain.areaName = reqArea.slice(0, 60);
    }
    const token = createSessionToken('driver', captain.id, captain.name);
    res.json({ token, role: 'driver', name: captain.name });
    return;
  }

  const normalizedInput = normalizePhoneLast10(identifier);
  if (normalizedInput.length < 10) {
    res.status(400).json({ error: 'Enter a valid 10-digit mobile number.' });
    return;
  }

  const otpKey = `login:${role}:${normalizedInput}`;
  const record = otpStore.get(otpKey);
  if (!record || record.channel !== 'whatsapp' || record.expiresAt < Date.now()) {
    otpStore.delete(otpKey);
    res.status(401).json({ error: 'Invalid or expired OTP.' });
    return;
  }
  if (!verifySecretString(otp, record.code)) {
    record.attemptsLeft -= 1;
    if (record.attemptsLeft <= 0) {
      otpStore.delete(otpKey);
    }
    res.status(401).json({ error: 'Invalid or expired OTP.' });
    return;
  }

  if (role === 'user') {
    const user = usersList.find((u) => normalizePhoneLast10(u.phone) === normalizedInput);
    if (!user) {
      otpStore.delete(otpKey);
      res.status(404).json({ error: 'No Rider account registered for this mobile number.' });
      return;
    }
    otpStore.delete(otpKey);
    if (hasDetectedCoords && reqArea) {
      user.homeLocation = { lat: reqLat, lng: reqLng, label: reqArea.slice(0, 80) };
      if (computeDistanceKm(user.homeLocation, user.officeLocation) > 60) {
        user.officeLocation = {
          lat: reqLat + 0.015,
          lng: reqLng + 0.02,
          label: `Work Hub · ${reqArea.split(',')[0].trim()}`.slice(0, 80),
        };
      }
    }
    const token = createSessionToken('user', user.id, user.name);
    res.json({ token, role: 'user', name: user.name });
    return;
  }

  const captain = driversList.find((d) => normalizePhoneLast10(d.phone) === normalizedInput);
  if (!captain) {
    otpStore.delete(otpKey);
    res.status(404).json({ error: 'No Captain account registered for this mobile number.' });
    return;
  }
  otpStore.delete(otpKey);
  if (hasDetectedCoords) {
    captain.currentPos = { lat: reqLat, lng: reqLng };
  }
  if (reqArea) {
    captain.areaName = reqArea.slice(0, 60);
  }
  const token = createSessionToken('driver', captain.id, captain.name);
  res.json({ token, role: 'driver', name: captain.name });
});

app.post('/api/auth/driver/register', (req, res) => {
  const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const rawPhone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
  const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
  const rawArea = typeof req.body?.areaName === 'string' ? req.body.areaName.trim() : '';
  const rawVehicleType = req.body?.vehicleType;
  const rawVehicleName = typeof req.body?.vehicleName === 'string' ? req.body.vehicleName.trim() : '';
  const rawPlate = typeof req.body?.vehiclePlate === 'string' ? req.body.vehiclePlate.trim().toUpperCase() : '';
  const gender: 'M' | 'F' = req.body?.gender === 'F' ? 'F' : 'M';
  const rawChannel = req.body?.verificationChannel;

  if (rawChannel !== undefined && rawChannel !== 'whatsapp' && rawChannel !== 'email') {
    res.status(400).json({ error: 'Invalid verification channel.' });
    return;
  }
  const verificationChannel: 'whatsapp' | 'email' = rawChannel === 'email' ? 'email' : 'whatsapp';

  if (rawName.length < 2) {
    res.status(400).json({ error: 'Enter your full name (minimum 2 characters).' });
    return;
  }
  const phoneDigits = normalizePhoneLast10(rawPhone);
  if (verificationChannel === 'whatsapp') {
    if (phoneDigits.length < 10) {
      res.status(400).json({ error: 'Enter a valid 10-digit mobile number.' });
      return;
    }
  } else {
    if (!isValidEmailAddress(rawEmail)) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    if (rawPhone && phoneDigits.length < 10) {
      res.status(400).json({ error: 'Enter a valid 10-digit mobile number or leave it blank.' });
      return;
    }
  }

  if (rawVehicleType !== 'bike' && rawVehicleType !== 'toto' && rawVehicleType !== 'car') {
    res.status(400).json({ error: 'Select vehicle type: Bike, Toto, or Cab.' });
    return;
  }
  if (rawVehicleName.length < 2) {
    res.status(400).json({ error: 'Enter your Bike / Toto / Car model name.' });
    return;
  }
  if (rawPlate.length < 3) {
    res.status(400).json({ error: 'Enter a valid vehicle number plate.' });
    return;
  }

  const normalizedEmail = isValidEmailAddress(rawEmail) ? normalizeEmail(rawEmail) : '';
  if (phoneDigits.length >= 10) {
    const existingPhone = driversList.find((d) => normalizePhoneLast10(d.phone) === phoneDigits);
    if (existingPhone) {
      res.status(409).json({
        error: 'Mobile number already registered. Switch to Captain Login with WhatsApp OTP.',
      });
      return;
    }
  }
  if (normalizedEmail) {
    const existingEmail = driversList.find((d) => normalizeEmail(d.email || '') === normalizedEmail);
    if (existingEmail) {
      res.status(409).json({
        error: 'Email address already registered. Switch to Captain Login with Email Code.',
      });
      return;
    }
  }

  if (whatsappRuntimeConfig.requireRegistrationOtp) {
    const regOtp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';
    const regOtpKey =
      verificationChannel === 'email'
        ? `email:reg:register_driver:${normalizedEmail}`
        : `reg:register_driver:${phoneDigits}`;
    const otpRecord = otpStore.get(regOtpKey);
    if (!otpRecord || otpRecord.channel !== verificationChannel || otpRecord.expiresAt < Date.now()) {
      otpStore.delete(regOtpKey);
      res.status(401).json({
        error:
          verificationChannel === 'email'
            ? 'Send and verify your email code before completing registration.'
            : 'Send and verify your WhatsApp OTP before completing registration.',
      });
      return;
    }
    if (!verifySecretString(regOtp, otpRecord.code)) {
      otpRecord.attemptsLeft -= 1;
      if (otpRecord.attemptsLeft <= 0) {
        otpStore.delete(regOtpKey);
      }
      res.status(401).json({
        error:
          verificationChannel === 'email'
            ? 'Invalid or expired registration email verification code.'
            : 'Invalid or expired registration WhatsApp OTP.',
      });
      return;
    }
    otpStore.delete(regOtpKey);
  }

  const formattedPhone =
    phoneDigits.length >= 10
      ? rawPhone.startsWith('+')
        ? rawPhone
        : `+91 ${phoneDigits.slice(0, 5)} ${phoneDigits.slice(5)}`
      : '';
  const areaLabel = rawArea || 'Kolkata, West Bengal';
  const reqLat = Number(req.body?.lat);
  const reqLng = Number(req.body?.lng);
  const hasValidCoords = Number.isFinite(reqLat) && Number.isFinite(reqLng) && Math.abs(reqLat) <= 90 && Math.abs(reqLng) <= 180;
  const areaToken = areaLabel.split(',')[0].trim().toLowerCase();
  const matchedZone = demandZones.find((z) =>
    z.name.toLowerCase().includes(areaToken)
  );
  const matchedIndiaHub = areaToken
    ? INDIA_LOCATIONS.find(
        (loc) =>
          loc.label.toLowerCase().includes(areaToken) ||
          loc.city.toLowerCase().includes(areaToken) ||
          loc.state.toLowerCase() === areaToken
      )
    : undefined;

  const newDriver: DriverProfile = {
    id: `drv-reg-${Date.now().toString().slice(-6)}`,
    name: rawName.slice(0, 60),
    phone: formattedPhone,
    ...(normalizedEmail ? { email: normalizedEmail } : {}),
    photo: gender === 'F' ? mohilaCaptainPhoto : primaryCaptainPhoto,
    vehicleType: rawVehicleType,
    vehiclePlate: rawPlate.slice(0, 20),
    gender,
    rating: 5.0,
    kycStatus: 'PENDING',
    kycDocs: {
      aadhaar: '',
      licence: '',
      selfieUploaded: false,
      bankAccount: '',
      upiId: '',
      rcRequired: false,
      vehicleName: rawVehicleName.slice(0, 60),
      locked: false,
    },
    dailyFeePaid: false,
    accountStatus: 'INACTIVE',
    isOnline: false,
    currentPos: hasValidCoords
      ? { lat: reqLat, lng: reqLng }
      : matchedZone
        ? { lat: matchedZone.lat, lng: matchedZone.lng }
        : matchedIndiaHub
          ? { lat: matchedIndiaHub.lat, lng: matchedIndiaHub.lng }
          : { lat: 22.5812, lng: 88.3489 },
    areaName: areaLabel.slice(0, 60),
    earningsToday: 0,
    earningsWeek: 0,
    earningsMonth: 0,
    walletBalance: 0,
    ridesCompletedToday: 0,
  };

  driversList.unshift(newDriver);
  const pendingKycCount = driversList.filter((d) => d.kycStatus === 'PENDING').length;
  pushAdminNotification({
    id: `notif-kyc-reg-${newDriver.id}`,
    category: 'KYC_PENDING',
    severity: pendingKycCount >= 5 ? 'critical' : 'warning',
    title: `New Captain KYC Pending: ${newDriver.name}`,
    message: `Driver ID ${newDriver.id} (${newDriver.vehiclePlate}) registered in ${newDriver.areaName}. Approve KYC to activate ID.`,
    targetTab: 'kyc',
    driverId: newDriver.id,
    metadata: { pendingKycCount, vehiclePlate: newDriver.vehiclePlate, locationLabel: newDriver.areaName },
  });
  broadcastEvent('state_update');
  const token = createSessionToken('driver', newDriver.id, newDriver.name);
  res.json({ token, role: 'driver', name: newDriver.name, needsKyc: true });
});

app.post('/api/auth/user/register', (req, res) => {
  const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const rawPhone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
  const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
  const rawArea = typeof req.body?.areaName === 'string' ? req.body.areaName.trim() : '';
  const reqLat = Number(req.body?.lat);
  const reqLng = Number(req.body?.lng);
  const rawChannel = req.body?.verificationChannel;

  if (rawChannel !== undefined && rawChannel !== 'whatsapp' && rawChannel !== 'email') {
    res.status(400).json({ error: 'Invalid verification channel.' });
    return;
  }
  const verificationChannel: 'whatsapp' | 'email' = rawChannel === 'email' ? 'email' : 'whatsapp';

  if (rawName.length < 2) {
    res.status(400).json({ error: 'Enter your full name (minimum 2 characters).' });
    return;
  }
  const phoneDigits = normalizePhoneLast10(rawPhone);
  if (verificationChannel === 'whatsapp') {
    if (phoneDigits.length < 10) {
      res.status(400).json({ error: 'Enter a valid 10-digit mobile number.' });
      return;
    }
  } else {
    if (!isValidEmailAddress(rawEmail)) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    if (rawPhone && phoneDigits.length < 10) {
      res.status(400).json({ error: 'Enter a valid 10-digit mobile number or leave it blank.' });
      return;
    }
  }

  const normalizedEmail = isValidEmailAddress(rawEmail) ? normalizeEmail(rawEmail) : '';
  if (phoneDigits.length >= 10) {
    const existingPhone = usersList.find((u) => normalizePhoneLast10(u.phone) === phoneDigits);
    if (existingPhone) {
      res.status(409).json({
        error: 'Mobile number already registered. Use Rider Login with WhatsApp OTP.',
      });
      return;
    }
  }
  if (normalizedEmail) {
    const existingEmail = usersList.find((u) => normalizeEmail(u.email || '') === normalizedEmail);
    if (existingEmail) {
      res.status(409).json({
        error: 'Email address already registered. Use Rider Login with Email Code.',
      });
      return;
    }
  }

  if (whatsappRuntimeConfig.requireRegistrationOtp) {
    const regOtp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';
    const regOtpKey =
      verificationChannel === 'email'
        ? `email:reg:register_user:${normalizedEmail}`
        : `reg:register_user:${phoneDigits}`;
    const otpRecord = otpStore.get(regOtpKey);
    if (!otpRecord || otpRecord.channel !== verificationChannel || otpRecord.expiresAt < Date.now()) {
      otpStore.delete(regOtpKey);
      res.status(401).json({
        error:
          verificationChannel === 'email'
            ? 'Send and verify your email code before completing registration.'
            : 'Send and verify your WhatsApp OTP before completing registration.',
      });
      return;
    }
    if (!verifySecretString(regOtp, otpRecord.code)) {
      otpRecord.attemptsLeft -= 1;
      if (otpRecord.attemptsLeft <= 0) {
        otpStore.delete(regOtpKey);
      }
      res.status(401).json({
        error:
          verificationChannel === 'email'
            ? 'Invalid or expired registration email verification code.'
            : 'Invalid or expired registration WhatsApp OTP.',
      });
      return;
    }
    otpStore.delete(regOtpKey);
  }

  const formattedPhone =
    phoneDigits.length >= 10
      ? rawPhone.startsWith('+')
        ? rawPhone
        : `+91 ${phoneDigits.slice(0, 5)} ${phoneDigits.slice(5)}`
      : '';
  const areaLabel = rawArea || 'Kolkata, West Bengal';
  const areaToken = areaLabel.split(',')[0].trim().toLowerCase();
  const matchedIndiaHub = areaToken
    ? INDIA_LOCATIONS.find(
        (loc) =>
          loc.label.toLowerCase().includes(areaToken) ||
          loc.city.toLowerCase().includes(areaToken) ||
          loc.state.toLowerCase() === areaToken
      )
    : undefined;
  const hasValidCoords = Number.isFinite(reqLat) && Number.isFinite(reqLng) && Math.abs(reqLat) <= 90 && Math.abs(reqLng) <= 180;
  const homeLat = hasValidCoords ? reqLat : matchedIndiaHub ? matchedIndiaHub.lat : 22.5646;
  const homeLng = hasValidCoords ? reqLng : matchedIndiaHub ? matchedIndiaHub.lng : 88.3167;

  const newUser: UserProfile = {
    id: `usr-reg-${Date.now().toString().slice(-6)}`,
    name: rawName.slice(0, 60),
    phone: formattedPhone,
    email: normalizedEmail || `rider${phoneDigits.slice(-4)}@yatra.in`,
    walletBalance: 0,
    homeLocation: { lat: homeLat, lng: homeLng, label: areaLabel.slice(0, 80) },
    officeLocation: { lat: homeLat + 0.015, lng: homeLng + 0.02, label: `Work Hub · ${areaLabel.split(',')[0].trim()}` },
  };

  usersList.unshift(newUser);
  const token = createSessionToken('user', newUser.id, newUser.name);
  res.json({ token, role: 'user', name: newUser.name });
});

app.post('/api/auth/google', async (req, res) => {
  const googleClientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
  if (!FIREBASE_PROJECT_ID && !googleClientId) {
    res.status(503).json({
      error: 'Google Sign-In is not configured on this server. Use WhatsApp OTP login or Rider registration.',
    });
    return;
  }

  const firebaseIdToken = typeof req.body?.firebaseIdToken === 'string' ? req.body.firebaseIdToken.trim() : '';
  const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
  if (!firebaseIdToken && !idToken) {
    res.status(401).json({ error: 'Verified Firebase or Google ID token is required.' });
    return;
  }

  let verifiedUid = '';
  let verifiedEmail = '';
  let verifiedName = '';
  if (firebaseIdToken) {
    if (!FIREBASE_PROJECT_ID) {
      res.status(503).json({ error: 'Firebase Authentication is not configured on this server.' });
      return;
    }
    try {
      const fbClaims = await adminAuth.verifyIdToken(firebaseIdToken);
      if (!fbClaims.email_verified || !fbClaims.email || !fbClaims.email.includes('@')) {
        res.status(401).json({ error: 'Verified Firebase email address is required.' });
        return;
      }
      verifiedUid = fbClaims.uid;
      verifiedEmail = fbClaims.email.trim().toLowerCase().slice(0, 80);
      verifiedName = (typeof fbClaims.name === 'string' && fbClaims.name.trim()
        ? fbClaims.name.trim()
        : verifiedEmail.split('@')[0]
      ).slice(0, 60);
    } catch {
      res.status(401).json({ error: 'Failed to verify Firebase ID token.' });
      return;
    }
  } else {
    if (!googleClientId) {
      res.status(503).json({ error: 'Google OAuth client ID is not configured.' });
      return;
    }
    try {
      const verifyRes = await fetch(
        `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`,
        { signal: AbortSignal.timeout(4000) }
      );
      if (!verifyRes.ok) {
        res.status(401).json({ error: 'Invalid Google ID token.' });
        return;
      }
      const tokenInfo = (await verifyRes.json()) as {
        aud?: string;
        email?: string;
        email_verified?: string | boolean;
        name?: string;
      };
      if (tokenInfo.aud !== googleClientId) {
        res.status(401).json({ error: 'Google ID token audience mismatch.' });
        return;
      }
      const isVerified = tokenInfo.email_verified === true || tokenInfo.email_verified === 'true';
      if (!isVerified || !tokenInfo.email || !tokenInfo.email.includes('@')) {
        res.status(401).json({ error: 'Verified Google email address is required.' });
        return;
      }
      verifiedEmail = tokenInfo.email.trim().toLowerCase().slice(0, 80);
      verifiedName = (tokenInfo.name || verifiedEmail.split('@')[0]).trim().slice(0, 60);
    } catch {
      res.status(401).json({ error: 'Failed to verify Google ID token.' });
      return;
    }
  }

  const reqLat = Number(req.body?.lat);
  const reqLng = Number(req.body?.lng);
  const reqArea = typeof req.body?.areaName === 'string' ? req.body.areaName.trim() : '';
  const hasDetectedCoords =
    Number.isFinite(reqLat) && Number.isFinite(reqLng) && Math.abs(reqLat) <= 90 && Math.abs(reqLng) <= 180;

  let user = usersList.find((u) => u.email.toLowerCase() === verifiedEmail);
  if (!user) {
    const homeLat = hasDetectedCoords ? reqLat : 22.5646;
    const homeLng = hasDetectedCoords ? reqLng : 88.3167;
    const homeLabel = reqArea ? reqArea.slice(0, 80) : 'Kolkata, West Bengal';
    user = {
      id: `usr-goog-${crypto.randomInt(100000, 999999)}`,
      name: verifiedName,
      phone: '',
      email: verifiedEmail,
      walletBalance: 0,
      homeLocation: { lat: homeLat, lng: homeLng, label: homeLabel },
      officeLocation: {
        lat: homeLat + 0.015,
        lng: homeLng + 0.02,
        label: `Work Hub · ${homeLabel.split(',')[0].trim()}`.slice(0, 80),
      },
    };
    usersList.unshift(user);
  } else if (hasDetectedCoords && reqArea) {
    user.homeLocation = { lat: reqLat, lng: reqLng, label: reqArea.slice(0, 80) };
  }

  if (isSqlConfigured() && verifiedUid) {
    void getOrCreateUser({
      uid: verifiedUid,
      email: verifiedEmail,
      name: user.name,
      phone: user.phone,
      homeCity: user.homeLocation.label,
      walletBalance: user.walletBalance,
    }).catch((err) => {
      console.error('Cloud SQL user sync error:', err);
    });
  }

  const token = createSessionToken('user', user.id, user.name);
  res.json({ token, role: 'user', name: user.name });
});

app.get('/api/sql/me', async (req: FirebaseAuthRequest, res) => {
  const fbUser = req.firebaseUser;
  if (!fbUser?.uid || !fbUser.email) {
    res.status(401).json({ error: 'Unauthorized: Firebase session required.' });
    return;
  }
  try {
    const dbUser = await getOrCreateUser({
      uid: fbUser.uid,
      email: fbUser.email,
      name: typeof fbUser.name === 'string' ? fbUser.name : undefined,
    });
    const userRides = await getUserRidesByUid(fbUser.uid);
    res.json({ user: dbUser, rides: userRides.map((r) => r.ride) });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Database query failed.';
    res.status(500).json({ error: msg });
  }
});

app.get('/api/auth/admin/status', (_req, res) => {
  const envConfigured = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
  const claimed = Boolean(claimedAdminCredential);
  res.json({
    configured: envConfigured || claimed,
    mode: envConfigured ? 'env' : claimed ? 'claimed' : 'first-run-claim',
  });
});

function checkAdminAuthRateLimit(req: Request): boolean {
  const now = Date.now();
  const key = extractClientPublicIp(req) || req.socket.remoteAddress || 'admin-local';
  const attempts = (adminAuthRateWindow.get(key) ?? []).filter((ts) => now - ts < 5 * 60 * 1000);
  adminAuthRateWindow.set(key, attempts);
  return attempts.length < 5;
}

function recordAdminAuthFailure(req: Request) {
  const now = Date.now();
  const key = extractClientPublicIp(req) || req.socket.remoteAddress || 'admin-local';
  const attempts = (adminAuthRateWindow.get(key) ?? []).filter((ts) => now - ts < 5 * 60 * 1000);
  attempts.push(now);
  adminAuthRateWindow.set(key, attempts);
}

app.post('/api/auth/admin/claim', (req, res) => {
  if (!checkAdminAuthRateLimit(req)) {
    res.status(429).json({ error: 'Too many failed Admin attempts. Wait a few minutes before retrying.' });
    return;
  }
  if (process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0) {
    res.status(409).json({ error: 'Admin passcode is configured via environment secret.' });
    return;
  }
  if (claimedAdminCredential) {
    res.status(409).json({ error: 'Admin passcode has already been claimed.' });
    return;
  }

  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
  const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';

  const configuredAdminEmail = whatsappRuntimeConfig.adminOtpEmail.trim().toLowerCase();
  const isAllowedClaimId =
    email === 'admin@yatra' || (Boolean(configuredAdminEmail) && email === configuredAdminEmail);
  if (!isAllowedClaimId || passcode.length < 4) {
    recordAdminAuthFailure(req);
    res.status(400).json({ error: 'Use admin@yatra and a passcode of at least 4 characters.' });
    return;
  }

  const adminOtpKey = 'login:admin:admin@yatra';
  const otpRecord = otpStore.get(adminOtpKey);
  if (!otpRecord || otpRecord.expiresAt < Date.now()) {
    otpStore.delete(adminOtpKey);
    recordAdminAuthFailure(req);
    res.status(401).json({ error: 'Invalid or expired OTP.' });
    return;
  }
  if (!verifySecretString(otp, otpRecord.code)) {
    otpRecord.attemptsLeft -= 1;
    if (otpRecord.attemptsLeft <= 0) otpStore.delete(adminOtpKey);
    recordAdminAuthFailure(req);
    res.status(401).json({ error: 'Invalid or expired OTP.' });
    return;
  }
  if (otpRecord.channel === 'email' && otpRecord.targetEmail && !whatsappRuntimeConfig.adminOtpEmail.trim()) {
    whatsappRuntimeConfig.adminOtpEmail = otpRecord.targetEmail;
  }
  otpStore.delete(adminOtpKey);

  const salt = crypto.randomBytes(16).toString('hex');
  const hashHex = hashPasscode(passcode, salt);
  claimedAdminCredential = { email: 'admin@yatra', salt, hashHex };

  const token = createSessionToken('admin', 'admin-root', 'YATRA Admin');
  res.json({ token, role: 'admin', name: 'YATRA Admin' });
});

app.post('/api/auth/admin/login', (req, res) => {
  if (!checkAdminAuthRateLimit(req)) {
    res.status(429).json({ error: 'Too many failed Admin attempts. Wait a few minutes before retrying.' });
    return;
  }
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
  const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';

  const configuredAdminEmail = whatsappRuntimeConfig.adminOtpEmail.trim().toLowerCase();
  const isAllowedAdminId =
    email === 'admin@yatra' || (Boolean(configuredAdminEmail) && email === configuredAdminEmail);
  if (!isAllowedAdminId) {
    recordAdminAuthFailure(req);
    res.status(401).json({ error: 'Invalid admin email.' });
    return;
  }

  const adminOtpKey = 'login:admin:admin@yatra';
  const otpRecord = otpStore.get(adminOtpKey);
  if (!otpRecord || otpRecord.expiresAt < Date.now()) {
    otpStore.delete(adminOtpKey);
    recordAdminAuthFailure(req);
    res.status(401).json({ error: 'Invalid or expired OTP.' });
    return;
  }
  if (!verifySecretString(otp, otpRecord.code)) {
    otpRecord.attemptsLeft -= 1;
    if (otpRecord.attemptsLeft <= 0) otpStore.delete(adminOtpKey);
    recordAdminAuthFailure(req);
    res.status(401).json({ error: 'Invalid or expired OTP.' });
    return;
  }

  const envPasscode = process.env.ADMIN_PASSCODE?.trim();
  if (envPasscode && envPasscode.length > 0) {
    if (!verifySecretString(passcode, envPasscode)) {
      otpRecord.attemptsLeft -= 1;
      if (otpRecord.attemptsLeft <= 0) otpStore.delete(adminOtpKey);
      recordAdminAuthFailure(req);
      res.status(401).json({ error: 'Invalid admin password.' });
      return;
    }
  } else if (claimedAdminCredential) {
    const candidateHash = hashPasscode(passcode, claimedAdminCredential.salt);
    if (!verifySecretString(candidateHash, claimedAdminCredential.hashHex)) {
      otpRecord.attemptsLeft -= 1;
      if (otpRecord.attemptsLeft <= 0) otpStore.delete(adminOtpKey);
      recordAdminAuthFailure(req);
      res.status(401).json({ error: 'Invalid admin password.' });
      return;
    }
  } else {
    res.status(403).json({ error: 'Admin passcode not yet claimed. Complete first-run setup first.' });
    return;
  }

  if (otpRecord.channel === 'email' && otpRecord.targetEmail && !whatsappRuntimeConfig.adminOtpEmail.trim()) {
    whatsappRuntimeConfig.adminOtpEmail = otpRecord.targetEmail;
  }
  otpStore.delete(adminOtpKey);
  const token = createSessionToken('admin', 'admin-root', 'YATRA Admin');
  res.json({ token, role: 'admin', name: 'YATRA Admin' });
});

// ---------- User (Rider) Protected Routes ----------

app.get('/api/user/state', requireRole('user'), (req, res) => {
  const session = (req as Request & { session?: SessionRecord }).session!;
  if (!findUserById(session.subjectId)) {
    res.status(401).json({ error: 'Authenticated rider account not found.' });
    return;
  }
  res.json(getUserState(session.subjectId));
});

app.post('/api/user/wallet/add', requireRole('user'), (req, res) => {
  const session = (req as Request & { session?: SessionRecord }).session!;
  const user = findUserById(session.subjectId);
  if (!user) {
    res.status(401).json({ error: 'Authenticated rider account not found.' });
    return;
  }
  const amount = Number(req.body?.amount);
  if (!Number.isFinite(amount) || amount < 10 || amount > 10000) {
    res.status(400).json({ error: 'Enter an amount between ₹10 and ₹10,000.' });
    return;
  }
  user.walletBalance += Math.round(amount);
  broadcastEvent('state_update');
  res.json(getUserState(user.id));
});

app.post('/api/user/location', requireRole('user'), async (req, res) => {
  const session = (req as Request & { session?: SessionRecord }).session!;
  const user = findUserById(session.subjectId);
  if (!user) {
    res.status(401).json({ error: 'Authenticated rider account not found.' });
    return;
  }
  const lat = Number(req.body?.lat);
  const lng = Number(req.body?.lng);
  const rawArea = typeof req.body?.areaName === 'string' ? req.body.areaName.trim() : '';
  const lang = req.body?.lang === 'hi' ? 'hi' : 'en';

  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    res.status(400).json({ error: 'Valid GPS coordinates are required.' });
    return;
  }

  let resolvedArea = rawArea;
  if (!resolvedArea) {
    const geo = await reverseGeocodePosition(lat, lng, lang);
    resolvedArea = geo.areaName;
  }

  user.homeLocation = { lat, lng, label: resolvedArea.slice(0, 80) };
  if (computeDistanceKm(user.homeLocation, user.officeLocation) > 60) {
    user.officeLocation = {
      lat: lat + 0.015,
      lng: lng + 0.02,
      label: `Work Hub · ${resolvedArea.split(',')[0].trim()}`.slice(0, 80),
    };
  }
  broadcastEvent('state_update');
  res.json(getUserState(user.id));
});

app.post('/api/user/saved-places', requireRole('user'), (req, res) => {
  const session = (req as Request & { session?: SessionRecord }).session!;
  const user = findUserById(session.subjectId);
  if (!user) {
    res.status(401).json({ error: 'Authenticated rider account not found.' });
    return;
  }
  const kind = req.body?.kind;
  const rawLoc = req.body?.location as Partial<LatLng> | undefined;
  const lat = Number(rawLoc?.lat);
  const lng = Number(rawLoc?.lng);
  const label = typeof rawLoc?.label === 'string' ? rawLoc.label.trim().slice(0, 80) : '';
  if (
    (kind !== 'home' && kind !== 'office') ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180 ||
    !label
  ) {
    res.status(400).json({ error: 'Invalid saved place payload.' });
    return;
  }
  const cleanLocation: LatLng = { lat, lng, label };
  if (kind === 'home') user.homeLocation = cleanLocation;
  else user.officeLocation = cleanLocation;
  res.json(getUserState(user.id));
});

app.post('/api/user/rides/book', requireRole('user'), (req, res) => {
  const session = (req as Request & { session?: SessionRecord }).session!;
  const user = findUserById(session.subjectId);
  if (!user) {
    res.status(401).json({ error: 'Authenticated rider account not found.' });
    return;
  }
  const vehicleType = req.body?.vehicleType as VehicleType;
  const rawPickup = req.body?.pickup as Partial<LatLng> | undefined;
  const rawDrop = req.body?.drop as Partial<LatLng> | undefined;
  const paymentMethod = req.body?.paymentMethod as PaymentMethod;
  const mohilaSafety = Boolean(req.body?.mohilaSafety);
  const isScheduled = Boolean(req.body?.isScheduled);
  const scheduledFor = typeof req.body?.scheduledFor === 'string' ? req.body.scheduledFor.trim().slice(0, 40) : null;
  const parcelCategory = (req.body?.parcelCategory as ParcelCategory) || null;
  const routeDistanceKm = Number(req.body?.distanceKm);
  const routeDurationMin = Number(req.body?.durationMin);

  if (!['bike', 'toto', 'car', 'parcel'].includes(vehicleType)) {
    res.status(400).json({ error: 'Invalid vehicle type.' });
    return;
  }
  const pLat = Number(rawPickup?.lat);
  const pLng = Number(rawPickup?.lng);
  const dLat = Number(rawDrop?.lat);
  const dLng = Number(rawDrop?.lng);
  const pLabel = typeof rawPickup?.label === 'string' ? rawPickup.label.trim().slice(0, 120) : '';
  const dLabel = typeof rawDrop?.label === 'string' ? rawDrop.label.trim().slice(0, 120) : '';
  if (
    !Number.isFinite(pLat) ||
    !Number.isFinite(pLng) ||
    !Number.isFinite(dLat) ||
    !Number.isFinite(dLng) ||
    Math.abs(pLat) > 90 ||
    Math.abs(pLng) > 180 ||
    Math.abs(dLat) > 90 ||
    Math.abs(dLng) > 180 ||
    !pLabel ||
    !dLabel
  ) {
    res.status(400).json({ error: 'Valid pickup and drop locations are required.' });
    return;
  }
  if (!['upi', 'cash', 'wallet'].includes(paymentMethod)) {
    res.status(400).json({ error: 'Invalid payment method.' });
    return;
  }

  const pickup: LatLng = { lat: pLat, lng: pLng, label: pLabel };
  const drop: LatLng = { lat: dLat, lng: dLng, label: dLabel };
  const distanceKm = Number.isFinite(routeDistanceKm) && routeDistanceKm > 0
    ? Math.round(routeDistanceKm * 10) / 10
    : computeDistanceKm(pickup, drop);
  const durationMin = Number.isFinite(routeDurationMin) && routeDurationMin > 0
    ? Math.round(routeDurationMin)
    : Math.max(6, Math.round(distanceKm * 3.1));

  const { fare, driverPayout } = computeFareServer(vehicleType, distanceKm);

  if (paymentMethod === 'wallet' && user.walletBalance < fare) {
    res.status(400).json({ error: 'Insufficient YATRA Wallet balance. Add money or switch to UPI/Cash.' });
    return;
  }

  const newRide: RideRecord = {
    id: `YTR-${crypto.randomInt(2000, 9999)}`,
    riderId: user.id,
    riderPhone: user.phone,
    riderName: user.name,
    driverId: null,
    driverName: null,
    driverPhone: null,
    driverPhoto: null,
    driverVehiclePlate: null,
    driverRating: null,
    isMohilaDriver: false,
    vehicleType,
    pickup,
    drop,
    distanceKm,
    durationMin,
    fare,
    driverPayout,
    paymentMethod,
    status: isScheduled ? 'SCHEDULED' : 'PENDING_DRIVER',
    startOtp: String(crypto.randomInt(1000, 9999)),
    mohilaSafety,
    isScheduled,
    scheduledFor,
    parcelCategory: vehicleType === 'parcel' ? (parcelCategory || 'Documents') : null,
    parcelProofPhoto: null,
    driverCurrentPos: null,
    shareToken: crypto.randomBytes(6).toString('hex'),
    rating: null,
    tipAmount: 0,
    chat: [
      {
        id: `msg-${Date.now()}`,
        senderRole: 'support',
        senderName: 'YATRA Safety',
        type: 'text',
        text: isScheduled
          ? `Ride scheduled for ${scheduledFor || 'tomorrow'}. No surge guaranteed.`
          : `Searching for nearby ${mohilaSafety ? 'Mohila / Trusted ' : ''}Captain around ${pickup.label}...`,
        timestamp: new Date().toISOString(),
      },
    ],
    createdAt: new Date().toISOString(),
    expiresAt: isScheduled ? null : Date.now() + 15000,
  };

  ridesList.unshift(newRide);
  if (isSqlConfigured()) {
    void upsertRideRecord(user.id, user.email, user.name, newRide).catch((err) => {
      console.error('Cloud SQL ride sync error:', err);
    });
  }
  broadcastEvent('state_update');
  res.json(getUserState(user.id));
});

app.post('/api/user/rides/:rideId/cancel', requireRole('user'), (req, res) => {
  const session = (req as Request & { session?: SessionRecord }).session!;
  const user = findUserById(session.subjectId);
  if (!user) {
    res.status(401).json({ error: 'Authenticated rider account not found.' });
    return;
  }
  const ride = ridesList.find((r) => r.id === req.params.rideId);
  if (!ride) {
    res.status(404).json({ error: 'Ride not found.' });
    return;
  }
  if (!isRideOwnedByUser(ride, user)) {
    res.status(403).json({ error: 'Forbidden: you cannot cancel another rider\'s ride.' });
    return;
  }
  if (ride.status === 'COMPLETED') {
    res.status(409).json({ error: 'Completed rides cannot be cancelled.' });
    return;
  }
  const wasAlreadyCancelled = ride.status === 'CANCELLED';
  ride.status = 'CANCELLED';
  if (!wasAlreadyCancelled) {
    recentCancellationEvents.push({
      rideId: ride.id,
      riderName: ride.riderName,
      areaName: ride.pickup.label,
      timestamp: Date.now(),
    });
    const stats = computeCancellationStats();
    if (stats.spikeActive) {
      pushAdminNotification({
        id: `notif-cancel-spike-${Date.now()}-${ride.id}`,
        category: 'HIGH_CANCELLATION',
        severity: stats.cancelledLast15m >= 3 || stats.cancellationRatePct >= 25 ? 'critical' : 'warning',
        title: `Unusually High Ride Cancellations (${stats.cancelledLast15m} in 15m)`,
        message: `${ride.id} (${ride.pickup.label}) cancelled by ${ride.riderName}. Fleet cancellation rate: ${stats.cancellationRatePct}% (${stats.totalCancelled} total cancelled).`,
        targetTab: 'overview',
        rideId: ride.id,
        metadata: {
          cancellationCount: stats.cancelledLast15m,
          cancellationRatePct: stats.cancellationRatePct,
          windowMinutes: 15,
          locationLabel: ride.pickup.label,
        },
      });
    }
  }
  broadcastEvent('state_update');
  res.json(getUserState(user.id));
});

app.post('/api/user/rides/:rideId/rate', requireRole('user'), (req, res) => {
  const session = (req as Request & { session?: SessionRecord }).session!;
  const user = findUserById(session.subjectId);
  if (!user) {
    res.status(401).json({ error: 'Authenticated rider account not found.' });
    return;
  }
  const ride = ridesList.find((r) => r.id === req.params.rideId);
  if (!ride) {
    res.status(404).json({ error: 'Ride not found.' });
    return;
  }
  if (!isRideOwnedByUser(ride, user)) {
    res.status(403).json({ error: 'Forbidden: you cannot rate another rider\'s ride.' });
    return;
  }
  if (ride.status !== 'COMPLETED') {
    res.status(409).json({ error: 'Only completed trips can be rated.' });
    return;
  }
  if (ride.rating !== null) {
    res.status(409).json({ error: 'This ride has already been rated.' });
    return;
  }
  const rating = Math.min(5, Math.max(1, Number(req.body?.rating) || 5));
  const tip = [0, 10, 20, 50].includes(Number(req.body?.tipAmount)) ? Number(req.body?.tipAmount) : 0;
  if (tip > 0 && user.walletBalance < tip) {
    res.status(400).json({ error: 'Insufficient YATRA Wallet balance for this tip amount.' });
    return;
  }
  const feedbackTag = typeof req.body?.feedbackTag === 'string' && req.body.feedbackTag.trim() ? req.body.feedbackTag.trim().slice(0, 60) : null;
  ride.rating = rating;
  ride.tipAmount = tip;
  if (feedbackTag) ride.feedbackTag = feedbackTag;
  if (tip > 0) {
    user.walletBalance -= tip;
    if (ride.driverId) {
      const drv = driversList.find((d) => d.id === ride.driverId);
      if (drv) {
        drv.walletBalance += tip;
        drv.earningsToday += tip;
        driverPaymentsList.unshift({
          id: `PAY-TIP-${Date.now()}`,
          driverId: drv.id,
          type: 'TIP',
          amount: tip,
          method: 'WALLET',
          reference: ride.id,
          description: `Rider tip from ${ride.riderName}`,
          status: 'CREDITED',
          createdAt: new Date().toISOString(),
        });
      }
    }
  }
  broadcastEvent('state_update');
  res.json(getUserState(user.id));
});

// Shared Ride Chat (User or Captain assigned to the ride)
app.post('/api/rides/:rideId/chat', requireAnySession(['user', 'driver']), (req, res) => {
  const session = (req as Request & { session?: SessionRecord }).session!;
  const ride = ridesList.find((r) => r.id === req.params.rideId);
  if (!ride) {
    res.status(404).json({ error: 'Ride not found.' });
    return;
  }
  if (session.role === 'user') {
    const user = findUserById(session.subjectId);
    if (!user || !isRideOwnedByUser(ride, user)) {
      res.status(403).json({ error: 'Forbidden: you do not own this ride chat.' });
      return;
    }
  } else if (!ride.driverId || ride.driverId !== session.subjectId) {
    res.status(403).json({ error: 'Forbidden: only the assigned Captain can message in this ride.' });
    return;
  }

  const type = req.body?.type === 'voice' ? 'voice' : 'text';
  const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 600) : '';
  if (!text) {
    res.status(400).json({ error: 'Message content required.' });
    return;
  }
  const msg: ChatMessage = {
    id: `msg-${Date.now()}-${crypto.randomInt(100, 999)}`,
    senderRole: session.role === 'driver' ? 'driver' : 'user',
    senderName: session.name,
    type,
    text,
    durationSec: type === 'voice' ? Number(req.body?.durationSec) || 4 : undefined,
    timestamp: new Date().toISOString(),
  };
  ride.chat.push(msg);
  broadcastEvent('state_update');
  res.json({ ok: true, chat: ride.chat });
});

function computeNearbyCaptainIds(lat: number, lng: number): string[] {
  const activeCaptainsWithDist = driversList
    .filter((d) => d.accountStatus === 'ACTIVE')
    .map((d) => ({
      id: d.id,
      dist: computeDistanceKm({ lat, lng }, d.currentPos),
    }))
    .sort((a, b) => a.dist - b.dist);

  const withinRadius = activeCaptainsWithDist.filter((d) => d.dist <= 25).map((d) => d.id);
  return withinRadius.length > 0
    ? withinRadius
    : activeCaptainsWithDist.slice(0, 3).map((d) => d.id);
}

function computeRawKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))) * 10) / 10;
}

async function findNearestPoliceStation(lat: number, lng: number): Promise<PoliceStationInfo> {
  const nearestArea = findNearestIndiaArea(lat, lng);
  const mapsApiKey = process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY || '';

  if (mapsApiKey) {
    try {
      const pRes = await fetch('https://places.googleapis.com/v1/places:searchNearby', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': mapsApiKey,
          'X-Goog-FieldMask':
            'places.id,places.displayName,places.formattedAddress,places.location,places.nationalPhoneNumber,places.googleMapsUri',
          'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
        },
        body: JSON.stringify({
          includedTypes: ['police'],
          maxResultCount: 3,
          rankPreference: 'DISTANCE',
          regionCode: 'IN',
          locationRestriction: {
            circle: {
              center: { latitude: lat, longitude: lng },
              radius: 15000.0,
            },
          },
        }),
        signal: AbortSignal.timeout(3500),
      });

      if (pRes.ok) {
        const pData = (await pRes.json()) as {
          places?: Array<{
            id?: string;
            displayName?: { text?: string };
            formattedAddress?: string;
            location?: { latitude?: number; longitude?: number };
            nationalPhoneNumber?: string;
            googleMapsUri?: string;
          }>;
        };
        const first = pData.places?.find(
          (pl) => Number.isFinite(pl.location?.latitude) && Number.isFinite(pl.location?.longitude)
        );
        if (first && first.location?.latitude !== undefined && first.location?.longitude !== undefined) {
          const stLat = first.location.latitude;
          const stLng = first.location.longitude;
          return {
            id: first.id || `pol-gp-${Date.now().toString().slice(-6)}`,
            name: first.displayName?.text || `${nearestArea.city} Police Station`,
            address: first.formattedAddress || nearestArea.areaName,
            lat: stLat,
            lng: stLng,
            distanceKm: Math.max(0.1, computeRawKm({ lat, lng }, { lat: stLat, lng: stLng })),
            phone: first.nationalPhoneNumber || '112',
            emergencyDial: '112',
            source: 'google_places',
            googleMapsUri:
              first.googleMapsUri ||
              `https://www.google.com/maps/search/?api=1&query=${stLat},${stLng}`,
          };
        }
      }
    } catch {
      // Fallback gracefully to India 112 Police Control Room
    }
  }

  const matchedHub = INDIA_LOCATIONS.find(
    (loc) =>
      loc.city.toLowerCase() === nearestArea.city.toLowerCase() &&
      loc.state.toLowerCase() === nearestArea.state.toLowerCase()
  );
  const fallbackLat = matchedHub ? matchedHub.lat : lat;
  const fallbackLng = matchedHub ? matchedHub.lng : lng;

  return {
    id: `pol-112-${nearestArea.city.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    name: `${nearestArea.city} Police Control Room (Emergency 112)`,
    address: `${nearestArea.areaName} · ${nearestArea.state}`,
    lat: fallbackLat,
    lng: fallbackLng,
    distanceKm: Math.max(0.1, computeRawKm({ lat, lng }, { lat: fallbackLat, lng: fallbackLng })),
    phone: '112',
    emergencyDial: '112',
    source: 'emergency_112',
    googleMapsUri: `https://www.google.com/maps/search/?api=1&query=police+station+${lat},${lng}`,
  };
}

function buildPoliceDispatchRecord(
  alert: { id: string; personName: string; phone: string; locationLabel: string; lat: number; lng: number },
  station: PoliceStationInfo,
  baseUrl: string,
  nowIso: string
): PoliceDispatchRecord {
  return {
    dispatchId: `POL-${alert.id}`,
    stationName: station.name,
    stationAddress: station.address,
    stationPhone: station.phone,
    emergencyDial: station.emergencyDial,
    status: 'CONNECTED',
    sharedCustomerName: alert.personName,
    sharedCustomerPhone: alert.phone,
    sharedLocationLabel: alert.locationLabel,
    sharedLat: alert.lat,
    sharedLng: alert.lng,
    liveShareUrl: `${baseUrl}/?sos=${encodeURIComponent(alert.id)}`,
    dispatchedAt: nowIso,
    lastSyncedAt: nowIso,
    pingCount: 1,
  };
}

// Shared SOS Trigger (User or Captain)
app.post('/api/sos', requireAnySession(['user', 'driver']), async (req, res) => {
  const session = (req as Request & { session?: SessionRecord }).session!;
  const actorUser = session.role === 'user' ? findUserById(session.subjectId) : null;
  const actorDriver = session.role === 'driver' ? findDriverById(session.subjectId) : null;
  if ((session.role === 'user' && !actorUser) || (session.role === 'driver' && !actorDriver)) {
    res.status(401).json({ error: 'Authenticated account not found.' });
    return;
  }
  const locationLabel = typeof req.body?.locationLabel === 'string' && req.body.locationLabel.trim()
    ? req.body.locationLabel.trim().slice(0, 120)
    : 'Kolkata / Howrah Corridor';
  const rawLat = Number(req.body?.lat);
  const rawLng = Number(req.body?.lng);
  const lat = Number.isFinite(rawLat) && Math.abs(rawLat) <= 90 ? rawLat : 22.5726;
  const lng = Number.isFinite(rawLng) && Math.abs(rawLng) <= 180 ? rawLng : 88.3639;
  const accuracyMeters = Number.isFinite(Number(req.body?.accuracyMeters))
    ? Math.round(Number(req.body.accuracyMeters))
    : undefined;
  const speedKmh = Number.isFinite(Number(req.body?.speedKmh))
    ? Math.max(0, Math.round(Number(req.body.speedKmh) * 10) / 10)
    : undefined;
  const heading = Number.isFinite(Number(req.body?.heading))
    ? Math.round(Number(req.body.heading))
    : undefined;
  const rideId = typeof req.body?.rideId === 'string' ? req.body.rideId : null;
  const nowIso = new Date().toISOString();
  const baseUrl = process.env.APP_URL || `${req.protocol}://${req.get('host') || 'localhost:3000'}`;

  const notifiedCaptainIds = session.role === 'user' ? computeNearbyCaptainIds(lat, lng) : [];
  const nearestPoliceStation = session.role === 'user'
    ? await findNearestPoliceStation(lat, lng)
    : undefined;

  if (session.role === 'user') {
    const existingOpen = sosAlerts.find(
      (a) => a.status === 'OPEN' && a.triggeredBy === 'user' && a.userId === session.subjectId
    );
    if (existingOpen) {
      existingOpen.lat = lat;
      existingOpen.lng = lng;
      existingOpen.locationLabel = locationLabel;
      existingOpen.accuracyMeters = accuracyMeters;
      existingOpen.speedKmh = speedKmh;
      existingOpen.heading = heading;
      existingOpen.lastUpdatedAt = nowIso;
      existingOpen.notifiedCaptainIds = notifiedCaptainIds;
      existingOpen.notifiedCaptainsCount = notifiedCaptainIds.length;
      if (nearestPoliceStation) {
        existingOpen.nearestPoliceStation = nearestPoliceStation;
        if (existingOpen.policeDispatch) {
          existingOpen.policeDispatch.stationName = nearestPoliceStation.name;
          existingOpen.policeDispatch.stationAddress = nearestPoliceStation.address;
          existingOpen.policeDispatch.stationPhone = nearestPoliceStation.phone;
          existingOpen.policeDispatch.sharedCustomerName = existingOpen.personName;
          existingOpen.policeDispatch.sharedCustomerPhone = existingOpen.phone;
          existingOpen.policeDispatch.sharedLocationLabel = locationLabel;
          existingOpen.policeDispatch.sharedLat = lat;
          existingOpen.policeDispatch.sharedLng = lng;
          existingOpen.policeDispatch.lastSyncedAt = nowIso;
          existingOpen.policeDispatch.pingCount += 1;
          existingOpen.policeDispatch.status = 'LIVE_SHARING';
        } else {
          existingOpen.policeDispatch = buildPoliceDispatchRecord(existingOpen, nearestPoliceStation, baseUrl, nowIso);
        }
      }
      existingOpen.locationHistory = [
        ...(existingOpen.locationHistory ?? []),
        { lat, lng, timestamp: nowIso },
      ].slice(-40);
      broadcastEvent('sos_location', { alert: existingOpen });
      broadcastEvent('state_update');
      res.json({ ok: true, alert: existingOpen, notifiedCaptainsCount: notifiedCaptainIds.length });
      return;
    }
  }

  const alertId = `SOS-${crypto.randomInt(500, 999)}`;
  const personPhone = session.role === 'driver' ? actorDriver!.phone : actorUser!.phone;

  const policeDispatch = nearestPoliceStation
    ? buildPoliceDispatchRecord(
        { id: alertId, personName: session.name, phone: personPhone, locationLabel, lat, lng },
        nearestPoliceStation,
        baseUrl,
        nowIso
      )
    : undefined;

  const alert: SosAlert = {
    id: alertId,
    rideId,
    userId: session.subjectId,
    triggeredBy: session.role === 'driver' ? 'driver' : 'user',
    personName: session.name,
    phone: personPhone,
    locationLabel,
    lat,
    lng,
    accuracyMeters,
    speedKmh,
    heading,
    lastUpdatedAt: nowIso,
    locationHistory: [{ lat, lng, timestamp: nowIso }],
    status: 'OPEN',
    notifiedCaptainIds,
    notifiedCaptainsCount: notifiedCaptainIds.length,
    nearestPoliceStation,
    policeDispatch,
    createdAt: nowIso,
  };
  sosAlerts.unshift(alert);
  if (whatsappRuntimeConfig.autoSyncSosAlerts && session.role === 'user') {
    void sendWhatsAppCloudMessage({
      toPhone: personPhone,
      text: `YATRA 24/7 SOS ALERT (${alertId}): Live GPS at ${locationLabel} (${lat.toFixed(5)}, ${lng.toFixed(5)})${nearestPoliceStation ? ` · Nearest Police: ${nearestPoliceStation.name}` : ''}. Support & Police Dispatch active.`,
      partyRole: 'user',
      partyId: session.subjectId,
      partyName: session.name,
      category: 'SOS_ALERT',
      source: 'in_app_sync',
    });
  }
  pushAdminNotification({
    id: `notif-sos-${alert.id}`,
    category: 'SOS',
    severity: 'critical',
    title: `CRITICAL SOS Alert: ${alert.personName}`,
    message: `${alert.id} (${alert.triggeredBy.toUpperCase()}) at ${alert.locationLabel} · ${alert.phone}${nearestPoliceStation ? ` · Police: ${nearestPoliceStation.name}` : ''}${notifiedCaptainIds.length > 0 ? ` · ${notifiedCaptainIds.length} Captains alerted` : ''}`,
    targetTab: 'overview',
    sosId: alert.id,
    metadata: { locationLabel: alert.locationLabel },
  });
  broadcastEvent('sos_location', { alert });
  broadcastEvent('state_update');
  res.json({ ok: true, alert, notifiedCaptainsCount: notifiedCaptainIds.length });
});

// Real-time SOS GPS Coordinate Stream Update
app.post('/api/sos/:alertId/location', requireAnySession(['user', 'driver']), async (req, res) => {
  const session = (req as Request & { session?: SessionRecord }).session!;
  const alert = sosAlerts.find((a) => a.id === req.params.alertId);
  if (!alert || alert.status !== 'OPEN') {
    res.status(404).json({ error: 'Active SOS alert not found.' });
    return;
  }
  if (!alert.userId || alert.userId !== session.subjectId || alert.triggeredBy !== session.role) {
    res.status(403).json({ error: 'Cannot update another user SOS location.' });
    return;
  }

  const lat = Number(req.body?.lat);
  const lng = Number(req.body?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    res.status(400).json({ error: 'Valid GPS coordinates are required.' });
    return;
  }

  const nowIso = new Date().toISOString();
  alert.lat = lat;
  alert.lng = lng;
  if (typeof req.body?.locationLabel === 'string' && req.body.locationLabel.trim()) {
    alert.locationLabel = req.body.locationLabel.trim().slice(0, 120);
  }
  if (Number.isFinite(Number(req.body?.accuracyMeters))) {
    alert.accuracyMeters = Math.round(Number(req.body.accuracyMeters));
  }
  if (Number.isFinite(Number(req.body?.speedKmh))) {
    alert.speedKmh = Math.max(0, Math.round(Number(req.body.speedKmh) * 10) / 10);
  }
  if (Number.isFinite(Number(req.body?.heading))) {
    alert.heading = Math.round(Number(req.body.heading));
  }
  alert.lastUpdatedAt = nowIso;

  const prevPoint = alert.locationHistory?.[alert.locationHistory.length - 1];
  const movedEnough =
    !prevPoint ||
    Math.abs(prevPoint.lat - lat) > 0.00001 ||
    Math.abs(prevPoint.lng - lng) > 0.00001;
  if (movedEnough) {
    alert.locationHistory = [...(alert.locationHistory ?? []), { lat, lng, timestamp: nowIso }].slice(-40);
  }

  if (alert.triggeredBy === 'user') {
    const notifiedCaptainIds = computeNearbyCaptainIds(lat, lng);
    alert.notifiedCaptainIds = notifiedCaptainIds;
    alert.notifiedCaptainsCount = notifiedCaptainIds.length;

    const baseUrl = process.env.APP_URL || `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
    if (!alert.nearestPoliceStation || computeRawKm({ lat, lng }, alert.nearestPoliceStation) > 18) {
      alert.nearestPoliceStation = await findNearestPoliceStation(lat, lng);
    } else {
      alert.nearestPoliceStation.distanceKm = Math.max(
        0.1,
        computeRawKm({ lat, lng }, alert.nearestPoliceStation)
      );
    }

    if (alert.policeDispatch) {
      alert.policeDispatch.stationName = alert.nearestPoliceStation.name;
      alert.policeDispatch.stationAddress = alert.nearestPoliceStation.address;
      alert.policeDispatch.stationPhone = alert.nearestPoliceStation.phone;
      alert.policeDispatch.sharedCustomerName = alert.personName;
      alert.policeDispatch.sharedCustomerPhone = alert.phone;
      alert.policeDispatch.sharedLocationLabel = alert.locationLabel;
      alert.policeDispatch.sharedLat = lat;
      alert.policeDispatch.sharedLng = lng;
      alert.policeDispatch.lastSyncedAt = nowIso;
      alert.policeDispatch.pingCount += 1;
      alert.policeDispatch.status = 'LIVE_SHARING';
    } else {
      alert.policeDispatch = buildPoliceDispatchRecord(alert, alert.nearestPoliceStation, baseUrl, nowIso);
    }
  }

  broadcastEvent('sos_location', { alert });
  broadcastEvent('state_update');
  res.json({ ok: true, alert });
});

app.post('/api/user/sos/:alertId/resolve', requireRole('user'), (req, res) => {
  const session = (req as Request & { session?: SessionRecord }).session!;
  const user = findUserById(session.subjectId);
  if (!user) {
    res.status(401).json({ error: 'Authenticated rider account not found.' });
    return;
  }
  const alert = sosAlerts.find((a) => a.id === req.params.alertId);
  if (!alert) {
    res.status(404).json({ error: 'SOS alert not found.' });
    return;
  }
  if (!alert.userId || alert.userId !== user.id || alert.triggeredBy !== 'user') {
    res.status(403).json({ error: 'Not authorized to resolve this SOS alert.' });
    return;
  }
  const nowIso = new Date().toISOString();
  alert.status = 'RESOLVED';
  alert.lastUpdatedAt = nowIso;
  if (alert.policeDispatch) {
    alert.policeDispatch.status = 'RESOLVED';
    alert.policeDispatch.lastSyncedAt = nowIso;
  }
  resolveAdminNotificationsBy((n) => n.category === 'SOS' && n.sosId === alert.id);
  broadcastEvent('sos_location', { alert });
  broadcastEvent('state_update');
  res.json(getUserState(user.id));
});

app.post('/api/user/support/message', requireRole('user'), async (req, res) => {
  const session = (req as Request & { session?: SessionRecord }).session!;
  const user = findUserById(session.subjectId);
  if (!user) {
    res.status(401).json({ error: 'Authenticated rider account not found.' });
    return;
  }
  const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 800) : '';
  const syncWhatsApp = req.body?.syncWhatsApp !== false && whatsappRuntimeConfig.autoSyncCustomerSupport;
  if (!text) {
    res.status(400).json({ error: 'Support message is required.' });
    return;
  }

  const thread = getUserSupportThread(user.id);
  const hadPreviousUserMsg = thread.some((m) => m.senderRole === 'user');
  const nowIso = new Date().toISOString();

  let waRecord: WhatsAppMessageRecord | null = null;
  if (syncWhatsApp) {
    whatsappMessagesLog.unshift({
      id: `wa-usr-sync-${Date.now()}`,
      direction: 'INBOUND',
      partyRole: 'user',
      partyId: user.id,
      partyName: user.name,
      phone: user.phone,
      category: 'SUPPORT_247',
      text,
      deliveryStatus: 'RECEIVED',
      source: 'in_app_sync',
      timestamp: nowIso,
    });
    waRecord = await sendWhatsAppCloudMessage({
      toPhone: user.phone,
      text: `YATRA 24/7 Care logged your message: "${text.slice(0, 140)}". Our Operations Desk is available 24/7.`,
      partyRole: 'user',
      partyId: user.id,
      partyName: user.name,
      category: 'SUPPORT_247',
      source: 'in_app_sync',
    });
  }

  thread.push({
    id: `usup-${Date.now()}`,
    senderRole: 'user',
    senderName: user.name,
    type: 'text',
    text,
    channel: syncWhatsApp ? 'whatsapp' : 'in_app',
    whatsappStatus: waRecord?.deliveryStatus,
    timestamp: nowIso,
  });

  if (!hadPreviousUserMsg) {
    thread.push({
      id: `usup-ack-${Date.now() + 1}`,
      senderRole: 'support',
      senderName: 'YATRA 24/7 Support Desk',
      type: 'text',
      text: `Request received by YATRA 24/7 Customer Support. Operations team has been alerted and will respond shortly.`,
      channel: syncWhatsApp ? 'whatsapp' : 'in_app',
      whatsappStatus: waRecord?.deliveryStatus,
      timestamp: new Date().toISOString(),
    });
  }

  pushAdminNotification({
    id: `notif-usup-${Date.now()}`,
    category: 'SYSTEM',
    severity: 'warning',
    title: `24/7 Support Chat: ${user.name}`,
    message: `${user.phone} · "${text.slice(0, 120)}"`,
    targetTab: syncWhatsApp ? 'whatsapp' : 'comms',
  });

  broadcastEvent('state_update');
  res.json(getUserState(user.id));
});

app.post('/api/user/complaints', requireRole('user'), async (req, res) => {
  const session = (req as Request & { session?: SessionRecord }).session!;
  const user = findUserById(session.subjectId);
  if (!user) {
    res.status(401).json({ error: 'Authenticated rider account not found.' });
    return;
  }
  const rawCategory = typeof req.body?.category === 'string' ? req.body.category.trim().toUpperCase() : 'OTHER';
  const validCategories: ComplaintCategory[] = [
    'SAFETY',
    'FARE_BILLING',
    'DRIVER_BEHAVIOUR',
    'LOST_ITEM',
    'APP_PAYMENT',
    'OTHER',
  ];
  const category: ComplaintCategory = validCategories.includes(rawCategory as ComplaintCategory)
    ? (rawCategory as ComplaintCategory)
    : 'OTHER';
  const subject = typeof req.body?.subject === 'string' ? req.body.subject.trim().slice(0, 160) : '';
  const description = typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 1000) : '';
  const rideId = typeof req.body?.rideId === 'string' && req.body.rideId.trim() ? req.body.rideId.trim() : null;

  if (subject.length < 3) {
    res.status(400).json({ error: 'Please enter a short complaint summary (at least 3 characters).' });
    return;
  }

  const nowIso = new Date().toISOString();
  const complaint: ComplaintItem = {
    id: `CMP-${crypto.randomInt(300, 999)}`,
    userId: user.id,
    fromName: user.name,
    phone: user.phone,
    role: 'user',
    category,
    rideId,
    subject,
    description: description || undefined,
    status: 'OPEN',
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  complaintsList.unshift(complaint);

  if (whatsappRuntimeConfig.autoSyncCustomerSupport) {
    await sendWhatsAppCloudMessage({
      toPhone: user.phone,
      text: `YATRA 24/7 Ticket ${complaint.id} [${category}]${rideId ? ` for Ride ${rideId}` : ''}: "${subject}". Tracked by Operations Desk.`,
      partyRole: 'user',
      partyId: user.id,
      partyName: user.name,
      category: 'COMPLAINT',
      source: 'in_app_sync',
    });
  }

  pushAdminNotification({
    id: `notif-cmp-${complaint.id}`,
    category: 'SYSTEM',
    severity: category === 'SAFETY' ? 'critical' : 'warning',
    title: `New Customer Complaint: ${user.name}`,
    message: `${complaint.id} [${category}]${rideId ? ` · Ride ${rideId}` : ''} · ${subject} · ${user.phone}`,
    targetTab: 'comms',
    rideId: rideId ?? undefined,
  });

  broadcastEvent('state_update');
  res.json(getUserState(user.id));
});

// ---------- Driver (YATRA Captain) Protected Routes ----------

app.get('/api/driver/state', requireRole('driver'), (req, res) => {
  const session = (req as Request & { session?: SessionRecord }).session!;
  if (!findDriverById(session.subjectId)) {
    res.status(401).json({ error: 'Authenticated captain account not found.' });
    return;
  }
  res.json(getDriverState(session.subjectId));
});

app.post('/api/driver/kyc', requireRole('driver'), (req, res) => {
  const session = (req as Request & { session?: SessionRecord }).session!;
  const driver = findDriverById(session.subjectId);
  if (!driver) {
    res.status(401).json({ error: 'Authenticated captain account not found.' });
    return;
  }
  if (isDriverKycSubmitted(driver)) {
    res.status(403).json({
      error: 'KYC details are locked once submitted and cannot be edited from the Driver portal.',
    });
    return;
  }
  const { aadhaar, licence, bankAccount, upiId, vehicleType, vehicleName, vehiclePlate } = req.body ?? {};
  const aadhaarClean = typeof aadhaar === 'string' ? aadhaar.trim() : '';
  const licenceClean = typeof licence === 'string' ? licence.trim() : '';
  const bankClean = typeof bankAccount === 'string' ? bankAccount.trim() : '';
  const upiClean = typeof upiId === 'string' ? upiId.trim() : '';

  if (!aadhaarClean || !licenceClean || !bankClean || !upiClean) {
    res.status(400).json({ error: 'Aadhaar, Driving Licence, Bank Account, and UPI ID are required for KYC.' });
    return;
  }

  driver.kycDocs.aadhaar = aadhaarClean.slice(0, 40);
  driver.kycDocs.licence = licenceClean.slice(0, 40);
  driver.kycDocs.bankAccount = bankClean.slice(0, 60);
  driver.kycDocs.upiId = upiClean.slice(0, 60);
  if (vehicleType === 'bike' || vehicleType === 'toto' || vehicleType === 'car') {
    driver.vehicleType = vehicleType;
  }
  if (typeof vehicleName === 'string' && vehicleName.trim()) {
    driver.kycDocs.vehicleName = vehicleName.trim().slice(0, 60);
  }
  if (typeof vehiclePlate === 'string' && vehiclePlate.trim()) {
    driver.vehiclePlate = vehiclePlate.trim().toUpperCase().slice(0, 20);
  }
  driver.kycDocs.selfieUploaded = true;
  driver.kycDocs.rcRequired = false;
  driver.kycDocs.locked = true;
  driver.kycDocs.submittedAt = new Date().toISOString();
  driver.kycStatus = 'PENDING';
  driver.accountStatus = 'INACTIVE';
  driver.isOnline = false;
  const pendingKycCount = driversList.filter((d) => d.kycStatus === 'PENDING').length;
  if (whatsappRuntimeConfig.autoSyncDriverSupport) {
    void sendWhatsAppCloudMessage({
      toPhone: driver.phone,
      text: `YATRA Captain KYC submitted for ${driver.name} (${driver.vehiclePlate}). Details locked & sent for 24/7 Admin verification.`,
      partyRole: 'driver',
      partyId: driver.id,
      partyName: driver.name,
      category: 'KYC_UPDATE',
      source: 'in_app_sync',
    });
  }
  pushAdminNotification({
    id: `notif-kyc-sub-${driver.id}-${Date.now()}`,
    category: 'KYC_PENDING',
    severity: pendingKycCount >= 5 ? 'critical' : 'warning',
    title: `KYC Submitted for Review: ${driver.name}`,
    message: `Driver ID ${driver.id} (${driver.vehiclePlate}) uploaded Aadhaar & Licence. Review to activate Driver ID.`,
    targetTab: 'kyc',
    driverId: driver.id,
    metadata: { pendingKycCount, vehiclePlate: driver.vehiclePlate },
  });
  broadcastEvent('state_update');
  res.json(getDriverState(driver.id));
});

app.post('/api/driver/location', requireRole('driver'), (req, res) => {
  const session = (req as Request & { session?: SessionRecord }).session!;
  const driver = findDriverById(session.subjectId);
  if (!driver) {
    res.status(401).json({ error: 'Authenticated captain account not found.' });
    return;
  }
  const lat = Number(req.body?.lat);
  const lng = Number(req.body?.lng);
  const areaName = typeof req.body?.areaName === 'string' ? req.body.areaName.trim() : '';

  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    res.status(400).json({ error: 'Valid GPS coordinates are required.' });
    return;
  }

  driver.currentPos = { lat, lng };
  if (areaName) {
    driver.areaName = areaName.slice(0, 60);
  }
  broadcastEvent('driver_location', {
    driverId: driver.id,
    currentPos: driver.currentPos,
    areaName: driver.areaName,
    isOnline: driver.isOnline,
  });
  broadcastEvent('state_update');
  res.json(getDriverState(driver.id));
});

app.post('/api/driver/daily-fee', requireRole('driver'), (req, res) => {
  const session = (req as Request & { session?: SessionRecord }).session!;
  const driver = findDriverById(session.subjectId);
  if (!driver) {
    res.status(401).json({ error: 'Authenticated captain account not found.' });
    return;
  }
  if (driver.accountStatus === 'BLOCKED' || driver.kycStatus === 'REJECTED') {
    res.status(403).json({ error: 'Account blocked or KYC rejected by Admin.' });
    return;
  }
  const method = req.body?.method;
  if (method !== 'upi' && method !== 'wallet' && method !== 'qr') {
    res.status(400).json({ error: 'Invalid daily fee payment method.' });
    return;
  }
  if (method === 'wallet') {
    if (driver.walletBalance < 15) {
      res.status(400).json({ error: 'Insufficient Captain Wallet balance for ₹15 pass.' });
      return;
    }
    driver.walletBalance -= 15;
  }
  driver.dailyFeePaid = true;
  if (driver.accountStatus === 'INACTIVE' && driver.kycStatus === 'APPROVED') {
    driver.accountStatus = 'ACTIVE';
  }
  const passMethod = method === 'wallet' ? 'WALLET' : method === 'qr' ? 'QR' : 'UPI';
  const nowIso = new Date().toISOString();
  driverPaymentsList.unshift({
    id: `PAY-PASS-${Date.now()}`,
    driverId: driver.id,
    type: 'DAILY_PASS',
    amount: -15,
    method: passMethod,
    reference: `PASS-${nowIso.slice(0, 10)}`,
    description: `Daily ₹15 Platform Pass via ${passMethod}`,
    status: 'DEBITED',
    createdAt: nowIso,
  });
  dailyFeePaymentsList.unshift({
    id: `DF15-${Date.now()}`,
    driverId: driver.id,
    driverName: driver.name,
    vehiclePlate: driver.vehiclePlate,
    paidDate: nowIso.slice(0, 10),
    paidAt: nowIso,
    method: passMethod,
    amount: 15,
    driverStatus: driver.accountStatus,
  });
  broadcastEvent('state_update');
  res.json(getDriverState(driver.id));
});

app.post('/api/driver/daily-fee/manual-request', requireRole('driver'), (req, res) => {
  const session = (req as Request & { session?: SessionRecord }).session!;
  const driver = findDriverById(session.subjectId);
  if (!driver) {
    res.status(401).json({ error: 'Authenticated captain account not found.' });
    return;
  }
  if (driver.accountStatus === 'BLOCKED' || driver.kycStatus === 'REJECTED') {
    res.status(403).json({ error: 'Account blocked or KYC rejected by Admin.' });
    return;
  }

  const modeRaw = String(req.body?.paymentMode || 'CASH').toUpperCase();
  const paymentMode: 'CASH' | 'UPI' | 'QR' =
    modeRaw === 'UPI' ? 'UPI' : modeRaw === 'QR' ? 'QR' : 'CASH';
  const referenceNote =
    typeof req.body?.referenceNote === 'string' && req.body.referenceNote.trim()
      ? req.body.referenceNote.trim().slice(0, 120)
      : `Manual ₹15 ${paymentMode} payment to Admin`;

  const nowIso = new Date().toISOString();
  const reqId = `MDR-${Date.now().toString().slice(-5)}`;

  // Automatic approval upon Captain manual payment submission
  driver.dailyFeePaid = true;
  if (driver.accountStatus === 'INACTIVE' && driver.kycStatus === 'APPROVED') {
    driver.accountStatus = 'ACTIVE';
  }

  manualDailyRequestsList.unshift({
    id: reqId,
    driverId: driver.id,
    driverName: driver.name,
    driverPhone: driver.phone,
    vehiclePlate: driver.vehiclePlate,
    paymentMode,
    referenceNote,
    amount: 15,
    status: 'APPROVED',
    createdAt: nowIso,
  });

  driverPaymentsList.unshift({
    id: `PAY-PASS-${Date.now()}`,
    driverId: driver.id,
    type: 'DAILY_PASS',
    amount: -15,
    method: paymentMode === 'CASH' ? 'UPI' : paymentMode,
    reference: reqId,
    description: `Manual ₹15 Pass to Admin (${paymentMode} · ${referenceNote}) · Auto-Approved`,
    status: 'DEBITED',
    createdAt: nowIso,
  });

  dailyFeePaymentsList.unshift({
    id: `DF15-${Date.now()}`,
    driverId: driver.id,
    driverName: driver.name,
    vehiclePlate: driver.vehiclePlate,
    paidDate: nowIso.slice(0, 10),
    paidAt: nowIso,
    method: paymentMode,
    amount: 15,
    driverStatus: driver.accountStatus,
  });

  broadcastEvent('state_update');
  res.json(getDriverState(driver.id));
});

app.post('/api/driver/toggle-online', requireRole('driver'), (req, res) => {
  const session = (req as Request & { session?: SessionRecord }).session!;
  const driver = findDriverById(session.subjectId);
  if (!driver) {
    res.status(401).json({ error: 'Authenticated captain account not found.' });
    return;
  }

  if (driver.kycStatus !== 'APPROVED') {
    res.status(403).json({ error: 'KYC must be approved by Admin to activate your Driver ID before going Online.' });
    return;
  }
  if (driver.accountStatus === 'BLOCKED') {
    res.status(403).json({ error: 'Account blocked by Admin.' });
    return;
  }
  if (!driver.dailyFeePaid || driver.accountStatus === 'INACTIVE') {
    res.status(403).json({ error: 'Driver ID is INACTIVE. Complete Admin KYC approval or Daily ₹15 pass to activate.' });
    return;
  }

  driver.isOnline = Boolean(req.body?.isOnline ?? !driver.isOnline);
  broadcastEvent('state_update');
  res.json(getDriverState(driver.id));
});

app.post('/api/driver/rides/:rideId/respond', requireRole('driver'), (req, res) => {
  const session = (req as Request & { session?: SessionRecord }).session!;
  const driver = findDriverById(session.subjectId);
  if (!driver) {
    res.status(401).json({ error: 'Authenticated captain account not found.' });
    return;
  }
  if (driver.kycStatus !== 'APPROVED' || driver.accountStatus !== 'ACTIVE' || !driver.dailyFeePaid || !driver.isOnline) {
    res.status(403).json({ error: 'Captain must be KYC-approved, active, paid ₹15 pass, and online to accept rides.' });
    return;
  }
  const ride = ridesList.find((r) => r.id === req.params.rideId);
  if (!ride) {
    res.status(404).json({ error: 'Ride not found.' });
    return;
  }
  const action = req.body?.action;
  if (action !== 'accept' && action !== 'reject') {
    res.status(400).json({ error: 'Action must be accept or reject.' });
    return;
  }
  if (ride.status !== 'PENDING_DRIVER') {
    res.status(409).json({ error: 'Ride already assigned or cancelled.' });
    return;
  }
  if (action === 'reject') {
    ride.expiresAt = Date.now() + 15000;
    broadcastEvent('state_update');
    res.json(getDriverState(driver.id));
    return;
  }

  const hasActiveRide = ridesList.some(
    (r) => r.driverId === driver.id && (r.status === 'ACCEPTED' || r.status === 'ARRIVED' || r.status === 'IN_PROGRESS')
  );
  if (hasActiveRide) {
    res.status(409).json({ error: 'Complete your current active ride before accepting another.' });
    return;
  }

  ride.status = 'ACCEPTED';
  ride.driverId = driver.id;
  ride.driverName = driver.name;
  ride.driverPhone = driver.phone;
  ride.driverPhoto = driver.photo;
  ride.driverVehiclePlate = driver.vehiclePlate;
  ride.driverRating = driver.rating;
  ride.isMohilaDriver = driver.gender === 'F';
  ride.driverCurrentPos = { ...driver.currentPos };
  ride.expiresAt = null;
  ride.chat.push({
    id: `msg-${Date.now()}`,
    senderRole: 'driver',
    senderName: driver.name,
    type: 'text',
    text: `Namaste! Captain ${driver.name} (${driver.vehiclePlate}) is on the way.`,
    timestamp: new Date().toISOString(),
  });
  broadcastEvent('state_update');
  res.json(getDriverState(driver.id));
});

app.post('/api/driver/rides/:rideId/start', requireRole('driver'), (req, res) => {
  const session = (req as Request & { session?: SessionRecord }).session!;
  const driver = findDriverById(session.subjectId);
  if (!driver) {
    res.status(401).json({ error: 'Authenticated captain account not found.' });
    return;
  }
  const ride = ridesList.find((r) => r.id === req.params.rideId);
  if (!ride) {
    res.status(404).json({ error: 'Ride not found.' });
    return;
  }
  if (ride.driverId !== driver.id) {
    res.status(403).json({ error: 'Forbidden: this ride is assigned to another Captain.' });
    return;
  }
  if (ride.status !== 'ACCEPTED' && ride.status !== 'ARRIVED') {
    res.status(409).json({ error: 'Ride is not awaiting Start OTP.' });
    return;
  }
  const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';
  if (!verifySecretString(otp, ride.startOtp)) {
    res.status(400).json({ error: 'Incorrect Rider 4-digit Start OTP.' });
    return;
  }
  ride.status = 'IN_PROGRESS';
  ride.driverCurrentPos = { lat: ride.pickup.lat, lng: ride.pickup.lng };
  broadcastEvent('state_update');
  res.json(getDriverState(driver.id));
});

app.post('/api/driver/rides/:rideId/move', requireRole('driver'), (req, res) => {
  const session = (req as Request & { session?: SessionRecord }).session!;
  const driver = findDriverById(session.subjectId);
  if (!driver) {
    res.status(401).json({ error: 'Authenticated captain account not found.' });
    return;
  }
  const ride = ridesList.find((r) => r.id === req.params.rideId);
  if (!ride) {
    res.status(404).json({ error: 'Ride not found.' });
    return;
  }
  if (ride.driverId !== driver.id) {
    res.status(403).json({ error: 'Forbidden: this ride is assigned to another Captain.' });
    return;
  }
  if (ride.status !== 'ACCEPTED' && ride.status !== 'ARRIVED' && ride.status !== 'IN_PROGRESS') {
    res.status(409).json({ error: 'Cannot advance GPS on an inactive trip.' });
    return;
  }
  const target = ride.status === 'ACCEPTED' ? ride.pickup : ride.drop;
  const cur = ride.driverCurrentPos || driver.currentPos;
  const nextLat = cur.lat + (target.lat - cur.lat) * 0.45;
  const nextLng = cur.lng + (target.lng - cur.lng) * 0.45;
  ride.driverCurrentPos = { lat: nextLat, lng: nextLng };
  driver.currentPos = { lat: nextLat, lng: nextLng };
  broadcastEvent('driver_location', {
    driverId: driver.id,
    currentPos: driver.currentPos,
    areaName: driver.areaName,
    isOnline: driver.isOnline,
  });
  broadcastEvent('state_update');
  res.json(getDriverState(driver.id));
});

app.post('/api/driver/rides/:rideId/complete', requireRole('driver'), (req, res) => {
  const session = (req as Request & { session?: SessionRecord }).session!;
  const driver = findDriverById(session.subjectId);
  if (!driver) {
    res.status(401).json({ error: 'Authenticated captain account not found.' });
    return;
  }
  const ride = ridesList.find((r) => r.id === req.params.rideId);
  if (!ride) {
    res.status(404).json({ error: 'Ride not found.' });
    return;
  }
  if (ride.driverId !== driver.id) {
    res.status(403).json({ error: 'Forbidden: this ride is assigned to another Captain.' });
    return;
  }
  if (ride.status !== 'IN_PROGRESS' && ride.status !== 'ARRIVED') {
    res.status(409).json({ error: 'Trip must be started with Rider Start OTP before completion.' });
    return;
  }
  if (ride.vehicleType === 'parcel') {
    ride.parcelProofPhoto = typeof req.body?.proofLabel === 'string' && req.body.proofLabel.trim()
      ? req.body.proofLabel.trim().slice(0, 120)
      : `Delivered · Photo Verified (${new Date().toLocaleTimeString()})`;
  }
  ride.status = 'COMPLETED';
  ride.driverCurrentPos = { lat: ride.drop.lat, lng: ride.drop.lng };
  driver.currentPos = { lat: ride.drop.lat, lng: ride.drop.lng };

  const riderAccount =
    (ride.riderId ? findUserById(ride.riderId) : null) ??
    usersList.find((u) => normalizePhoneLast10(u.phone) === normalizePhoneLast10(ride.riderPhone));
  if (ride.paymentMethod === 'wallet' && riderAccount && riderAccount.walletBalance >= ride.fare) {
    riderAccount.walletBalance -= ride.fare;
  }

  driver.earningsToday += ride.driverPayout;
  driver.earningsWeek += ride.driverPayout;
  driver.earningsMonth += ride.driverPayout;
  driver.walletBalance += ride.driverPayout;
  driver.ridesCompletedToday += 1;

  driverPaymentsList.unshift({
    id: `PAY-RD-${Date.now()}`,
    driverId: driver.id,
    type: 'RIDE_PAYOUT',
    amount: ride.driverPayout,
    method: ride.paymentMethod.toUpperCase() as 'UPI' | 'CASH' | 'WALLET',
    reference: ride.id,
    description: `${ride.vehicleType.toUpperCase()} trip with ${ride.riderName} (${ride.distanceKm} km)`,
    status: 'CREDITED',
    createdAt: new Date().toISOString(),
  });

  broadcastEvent('state_update');
  res.json(getDriverState(driver.id));
});

app.post('/api/driver/wallet/withdraw', requireRole('driver'), (req, res) => {
  const session = (req as Request & { session?: SessionRecord }).session!;
  const driver = findDriverById(session.subjectId);
  if (!driver) {
    res.status(401).json({ error: 'Authenticated captain account not found.' });
    return;
  }
  if (driver.accountStatus === 'BLOCKED') {
    res.status(403).json({ error: 'Account blocked by Admin.' });
    return;
  }
  const amount = Number(req.body?.amount);
  const methodRaw = String(req.body?.method || 'UPI').toUpperCase();
  const payoutMethod: 'UPI' | 'BANK' = methodRaw === 'BANK' ? 'BANK' : 'UPI';
  const rawDestination = typeof req.body?.destination === 'string' ? req.body.destination.trim() : '';
  const targetAccount = (
    rawDestination ||
    (payoutMethod === 'BANK' ? driver.kycDocs.bankAccount : driver.kycDocs.upiId)
  ).slice(0, 80);

  if (!targetAccount) {
    res.status(400).json({
      error:
        payoutMethod === 'BANK'
          ? 'Enter a valid Bank Account / IFSC for withdrawal.'
          : 'Enter a valid UPI ID for withdrawal.',
    });
    return;
  }

  if (!Number.isFinite(amount) || amount < 100 || amount > driver.walletBalance) {
    res.status(400).json({ error: 'Enter a valid amount (minimum ₹100, within Wallet Balance).' });
    return;
  }
  const roundedAmount = Math.round(amount);
  driver.walletBalance -= roundedAmount;
  driverPaymentsList.unshift({
    id: `PAY-WDR-${Date.now()}`,
    driverId: driver.id,
    type: 'WITHDRAWAL',
    amount: -roundedAmount,
    method: payoutMethod,
    reference: targetAccount,
    description:
      payoutMethod === 'BANK'
        ? `Bank Withdrawal to ${targetAccount}`
        : `UPI Withdrawal to ${targetAccount}`,
    status: 'SETTLED',
    createdAt: new Date().toISOString(),
  });
  broadcastEvent('state_update');
  res.json(getDriverState(driver.id));
});

app.post('/api/driver/support', requireRole('driver'), async (req, res) => {
  const session = (req as Request & { session?: SessionRecord }).session!;
  const driver = findDriverById(session.subjectId);
  if (!driver) {
    res.status(401).json({ error: 'Authenticated captain account not found.' });
    return;
  }
  const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 800) : '';
  const syncWhatsApp = req.body?.syncWhatsApp !== false && whatsappRuntimeConfig.autoSyncDriverSupport;
  if (!text) {
    res.status(400).json({ error: 'Message required.' });
    return;
  }

  const thread = getDriverSupportThread(driver.id);
  const nowIso = new Date().toISOString();
  let waRecord: WhatsAppMessageRecord | null = null;

  if (syncWhatsApp) {
    whatsappMessagesLog.unshift({
      id: `wa-drv-sync-${Date.now()}`,
      direction: 'INBOUND',
      partyRole: 'driver',
      partyId: driver.id,
      partyName: driver.name,
      phone: driver.phone,
      category: 'SUPPORT_247',
      text,
      deliveryStatus: 'RECEIVED',
      source: 'in_app_sync',
      timestamp: nowIso,
    });
    waRecord = await sendWhatsAppCloudMessage({
      toPhone: driver.phone,
      text: `YATRA Captain 24/7 Desk received your message (${driver.vehiclePlate}): "${text.slice(0, 140)}".`,
      partyRole: 'driver',
      partyId: driver.id,
      partyName: driver.name,
      category: 'SUPPORT_247',
      source: 'in_app_sync',
    });
  }

  thread.push({
    id: `sup-${Date.now()}`,
    senderRole: 'driver',
    senderName: driver.name,
    type: 'text',
    text,
    channel: syncWhatsApp ? 'whatsapp' : 'in_app',
    whatsappStatus: waRecord?.deliveryStatus,
    timestamp: nowIso,
  });
  thread.push({
    id: `sup-rep-${Date.now() + 1}`,
    senderRole: 'support',
    senderName: 'YATRA Captain Desk',
    type: 'text',
    text: 'Ticket logged with 24/7 Operations Desk & WhatsApp Business Support. Priority callback & dispatch team notified.',
    channel: syncWhatsApp ? 'whatsapp' : 'in_app',
    whatsappStatus: waRecord?.deliveryStatus,
    timestamp: new Date().toISOString(),
  });

  pushAdminNotification({
    id: `notif-dsup-${Date.now()}`,
    category: 'SYSTEM',
    severity: 'info',
    title: `Captain 24/7 Support: ${driver.name}`,
    message: `${driver.vehiclePlate} (${driver.phone}) · "${text.slice(0, 120)}"`,
    targetTab: 'whatsapp',
    driverId: driver.id,
  });

  broadcastEvent('state_update');
  res.json(getDriverState(driver.id));
});

// ---------- Admin Protected Routes ----------

app.get('/api/admin/state', requireRole('admin'), (_req, res) => {
  res.json(getAdminState());
});

app.get('/api/admin/drivers/search', requireRole('admin'), (req, res) => {
  const rawQuery = typeof req.query?.q === 'string' ? req.query.q.trim() : '';
  const requestedDriverId = typeof req.query?.driverId === 'string' ? req.query.driverId.trim() : '';
  const normalizePlate = (s: string) => s.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const qNorm = normalizePlate(rawQuery);
  const qLower = rawQuery.toLowerCase();

  const matches = qLower
    ? driversList.filter((d) => {
        const plateNormalized = normalizePlate(d.vehiclePlate);
        const phoneNormalized = normalizePlate(d.phone);
        return (
          (qNorm.length > 0 && plateNormalized.includes(qNorm)) ||
          (qNorm.length > 0 && phoneNormalized.includes(qNorm)) ||
          d.vehiclePlate.toLowerCase().includes(qLower) ||
          d.name.toLowerCase().includes(qLower) ||
          d.areaName.toLowerCase().includes(qLower) ||
          (d.kycDocs.vehicleName ?? '').toLowerCase().includes(qLower)
        );
      })
    : driversList.slice(0, 20);

  matches.sort((a, b) => {
    const aExact = qNorm && normalizePlate(a.vehiclePlate) === qNorm ? 1 : 0;
    const bExact = qNorm && normalizePlate(b.vehiclePlate) === qNorm ? 1 : 0;
    if (aExact !== bExact) return bExact - aExact;
    const aStarts = qNorm && normalizePlate(a.vehiclePlate).startsWith(qNorm) ? 1 : 0;
    const bStarts = qNorm && normalizePlate(b.vehiclePlate).startsWith(qNorm) ? 1 : 0;
    return bStarts - aStarts;
  });

  const selectedDriver =
    (requestedDriverId ? driversList.find((d) => d.id === requestedDriverId) : undefined) ??
    matches[0] ??
    null;

  if (!selectedDriver) {
    const emptyResult: AdminDriverLookupResult = {
      matches: [],
      selectedDriver: null,
      activeRide: null,
      tripHistory: [],
      paymentHistory: [],
    };
    res.json(emptyResult);
    return;
  }

  const activeRide =
    ridesList.find(
      (r) =>
        r.driverId === selectedDriver.id &&
        (r.status === 'ACCEPTED' || r.status === 'ARRIVED' || r.status === 'IN_PROGRESS')
    ) ?? null;

  const tripHistory = ridesList
    .filter((r) => r.driverId === selectedDriver.id)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const paymentHistory = driverPaymentsList
    .filter((p) => p.driverId === selectedDriver.id)
    .slice(0, 30);

  const payload: AdminDriverLookupResult = {
    matches: matches.slice(0, 25),
    selectedDriver,
    activeRide,
    tripHistory,
    paymentHistory,
  };
  res.json(payload);
});

app.post('/api/admin/kyc/:driverId', requireRole('admin'), (req, res) => {
  const drv = driversList.find((d) => d.id === req.params.driverId);
  if (!drv) {
    res.status(404).json({ error: 'Driver not found.' });
    return;
  }
  const decision = req.body?.decision;
  if (decision !== 'APPROVED' && decision !== 'REJECTED') {
    res.status(400).json({ error: 'Decision must be APPROVED or REJECTED.' });
    return;
  }
  drv.kycStatus = decision;
  if (decision === 'APPROVED') {
    drv.accountStatus = 'ACTIVE';
    if (!drv.dailyFeePaid) {
      drv.dailyFeePaid = true;
      const nowIso = new Date().toISOString();
      dailyFeePaymentsList.unshift({
        id: `DF15-KYC-${Date.now()}`,
        driverId: drv.id,
        driverName: drv.name,
        vehiclePlate: drv.vehiclePlate,
        paidDate: nowIso.slice(0, 10),
        paidAt: nowIso,
        method: 'ADMIN',
        amount: 15,
        driverStatus: drv.accountStatus,
      });
    }
  } else {
    drv.accountStatus = 'INACTIVE';
    drv.isOnline = false;
  }
  resolveAdminNotificationsBy((n) => n.category === 'KYC_PENDING' && n.driverId === drv.id);
  if (whatsappRuntimeConfig.autoSyncDriverSupport) {
    void sendWhatsAppCloudMessage({
      toPhone: drv.phone,
      text:
        decision === 'APPROVED'
          ? `Congratulations Captain ${drv.name}! Your KYC (${drv.vehiclePlate}) is APPROVED and Driver ID is ACTIVE for 24/7 rides.`
          : `YATRA KYC Update for ${drv.name} (${drv.vehiclePlate}): Verification was REJECTED. Contact 24/7 WhatsApp Support for review.`,
      partyRole: 'driver',
      partyId: drv.id,
      partyName: drv.name,
      category: 'KYC_UPDATE',
      source: 'admin_console',
    });
  }
  broadcastEvent('state_update');
  res.json(getAdminState());
});

app.post('/api/admin/drivers/:driverId/kyc', requireRole('admin'), (req, res) => {
  const drv = driversList.find((d) => d.id === req.params.driverId);
  if (!drv) {
    res.status(404).json({ error: 'Driver not found.' });
    return;
  }

  const {
    aadhaar,
    licence,
    bankAccount,
    upiId,
    vehicleType,
    vehicleName,
    vehiclePlate,
    kycStatus,
  } = req.body ?? {};

  const aadhaarClean = typeof aadhaar === 'string' ? aadhaar.trim() : '';
  const licenceClean = typeof licence === 'string' ? licence.trim() : '';
  const bankClean = typeof bankAccount === 'string' ? bankAccount.trim() : '';
  const upiClean = typeof upiId === 'string' ? upiId.trim() : '';

  if (!aadhaarClean || !licenceClean || !bankClean || !upiClean) {
    res.status(400).json({ error: 'Aadhaar, Driving Licence, Bank Account, and UPI ID are required.' });
    return;
  }

  drv.kycDocs.aadhaar = aadhaarClean.slice(0, 40);
  drv.kycDocs.licence = licenceClean.slice(0, 40);
  drv.kycDocs.bankAccount = bankClean.slice(0, 60);
  drv.kycDocs.upiId = upiClean.slice(0, 60);
  if (vehicleType === 'bike' || vehicleType === 'toto' || vehicleType === 'car' || vehicleType === 'parcel') {
    drv.vehicleType = vehicleType;
  }
  if (typeof vehicleName === 'string') {
    drv.kycDocs.vehicleName = vehicleName.trim().slice(0, 60);
  }
  if (typeof vehiclePlate === 'string' && vehiclePlate.trim()) {
    drv.vehiclePlate = vehiclePlate.trim().toUpperCase().slice(0, 20);
  }
  drv.kycDocs.selfieUploaded = true;
  drv.kycDocs.rcRequired = false;
  drv.kycDocs.locked = true;
  if (!drv.kycDocs.submittedAt) {
    drv.kycDocs.submittedAt = new Date().toISOString();
  }

  if (kycStatus === 'APPROVED' || kycStatus === 'PENDING' || kycStatus === 'REJECTED') {
    drv.kycStatus = kycStatus;
    if (kycStatus === 'APPROVED') {
      drv.accountStatus = 'ACTIVE';
      if (!drv.dailyFeePaid) {
        drv.dailyFeePaid = true;
        const nowIso = new Date().toISOString();
        dailyFeePaymentsList.unshift({
          id: `DF15-KYC-${Date.now()}`,
          driverId: drv.id,
          driverName: drv.name,
          vehiclePlate: drv.vehiclePlate,
          paidDate: nowIso.slice(0, 10),
          paidAt: nowIso,
          method: 'ADMIN',
          amount: 15,
          driverStatus: drv.accountStatus,
        });
      }
      resolveAdminNotificationsBy((n) => n.category === 'KYC_PENDING' && n.driverId === drv.id);
    } else {
      drv.accountStatus = 'INACTIVE';
      drv.isOnline = false;
    }
  }

  broadcastEvent('state_update');
  res.json(getAdminState());
});

app.post('/api/admin/drivers/:driverId/daily-inactive', requireRole('admin'), (req, res) => {
  const drv = driversList.find((d) => d.id === req.params.driverId);
  if (!drv) {
    res.status(404).json({ error: 'Driver not found.' });
    return;
  }
  drv.accountStatus = 'INACTIVE';
  drv.isOnline = false;
  broadcastEvent('state_update');
  res.json(getAdminState());
});

app.post('/api/admin/drivers/:driverId/collect-daily-15', requireRole('admin'), (req, res) => {
  const drv = driversList.find((d) => d.id === req.params.driverId);
  if (!drv) {
    res.status(404).json({ error: 'Driver not found.' });
    return;
  }
  const methodRaw = String(req.body?.method || 'ADMIN').toUpperCase();
  const method: 'UPI' | 'QR' | 'CASH' | 'ADMIN' =
    methodRaw === 'CASH' ? 'CASH' : methodRaw === 'UPI' ? 'UPI' : methodRaw === 'QR' ? 'QR' : 'ADMIN';
  const referenceNote =
    typeof req.body?.referenceNote === 'string' && req.body.referenceNote.trim()
      ? req.body.referenceNote.trim()
      : `Collected by Admin (${method})`;

  drv.dailyFeePaid = true;
  if (drv.accountStatus === 'INACTIVE') {
    drv.accountStatus = 'ACTIVE';
  }
  for (const reqItem of manualDailyRequestsList) {
    if (reqItem.driverId === drv.id && reqItem.status === 'PENDING') {
      reqItem.status = 'APPROVED';
    }
  }
  const nowIso = new Date().toISOString();
  driverPaymentsList.unshift({
    id: `PAY-PASS-${Date.now()}`,
    driverId: drv.id,
    type: 'DAILY_PASS',
    amount: -15,
    method: method === 'CASH' ? 'UPI' : method === 'ADMIN' ? 'UPI' : method,
    reference: `PASS-${nowIso.slice(0, 10)}`,
    description: `Daily ₹15 Platform Pass · ${referenceNote}`,
    status: 'DEBITED',
    createdAt: nowIso,
  });
  dailyFeePaymentsList.unshift({
    id: `DF15-${Date.now()}`,
    driverId: drv.id,
    driverName: drv.name,
    vehiclePlate: drv.vehiclePlate,
    paidDate: nowIso.slice(0, 10),
    paidAt: nowIso,
    method,
    amount: 15,
    driverStatus: drv.accountStatus,
  });
  broadcastEvent('state_update');
  res.json(getAdminState());
});

app.post('/api/admin/daily-15/manual-requests/:requestId', requireRole('admin'), (req, res) => {
  const request = manualDailyRequestsList.find((r) => r.id === req.params.requestId);
  if (!request) {
    res.status(404).json({ error: 'Manual payment request not found.' });
    return;
  }
  const decision = req.body?.decision;
  if (decision !== 'APPROVED' && decision !== 'REJECTED') {
    res.status(400).json({ error: 'Decision must be APPROVED or REJECTED.' });
    return;
  }
  request.status = decision;

  if (decision === 'APPROVED') {
    const drv = driversList.find((d) => d.id === request.driverId);
    if (drv) {
      drv.dailyFeePaid = true;
      if (drv.accountStatus === 'INACTIVE') {
        drv.accountStatus = 'ACTIVE';
      }
      const nowIso = new Date().toISOString();
      driverPaymentsList.unshift({
        id: `PAY-PASS-${Date.now()}`,
        driverId: drv.id,
        type: 'DAILY_PASS',
        amount: -15,
        method: request.paymentMode === 'CASH' ? 'UPI' : request.paymentMode,
        reference: request.id,
        description: `Manual ₹15 Pass Approved by Admin (${request.paymentMode} · ${request.referenceNote})`,
        status: 'DEBITED',
        createdAt: nowIso,
      });
      dailyFeePaymentsList.unshift({
        id: `DF15-${Date.now()}`,
        driverId: drv.id,
        driverName: drv.name,
        vehiclePlate: drv.vehiclePlate,
        paidDate: nowIso.slice(0, 10),
        paidAt: nowIso,
        method: request.paymentMode,
        amount: 15,
        driverStatus: drv.accountStatus,
      });
    }
  }

  broadcastEvent('state_update');
  res.json(getAdminState());
});

app.post('/api/admin/daily-15/enforce-all', requireRole('admin'), (_req, res) => {
  for (const drv of driversList) {
    if (!drv.dailyFeePaid && drv.accountStatus !== 'BLOCKED') {
      drv.accountStatus = 'INACTIVE';
      drv.isOnline = false;
    }
  }
  broadcastEvent('state_update');
  res.json(getAdminState());
});

app.post('/api/admin/drivers/:driverId/status', requireRole('admin'), (req, res) => {
  const drv = driversList.find((d) => d.id === req.params.driverId);
  if (!drv) {
    res.status(404).json({ error: 'Driver not found.' });
    return;
  }
  const status = req.body?.status;
  if (status !== 'ACTIVE' && status !== 'BLOCKED') {
    res.status(400).json({ error: 'Invalid status.' });
    return;
  }
  drv.accountStatus = status;
  if (status === 'BLOCKED') drv.isOnline = false;
  broadcastEvent('state_update');
  res.json(getAdminState());
});

app.post('/api/admin/fares', requireRole('admin'), (req, res) => {
  const { bikePerKm, totoPerKm, carPerKm, parcelPerKm } = req.body ?? {};
  if (Number.isFinite(Number(bikePerKm)) && Number(bikePerKm) >= 5) fareConfig.bikePerKm = Number(bikePerKm);
  if (Number.isFinite(Number(totoPerKm)) && Number(totoPerKm) >= 5) fareConfig.totoPerKm = Number(totoPerKm);
  if (Number.isFinite(Number(carPerKm)) && Number(carPerKm) >= 8) fareConfig.carPerKm = Number(carPerKm);
  if (Number.isFinite(Number(parcelPerKm)) && Number(parcelPerKm) >= 5) fareConfig.parcelPerKm = Number(parcelPerKm);
  if (isSqlConfigured()) {
    void upsertFareSettings(fareConfig).catch((err) => {
      console.error('Cloud SQL fare sync error:', err);
    });
  }
  broadcastEvent('state_update');
  res.json(getAdminState());
});

app.post('/api/admin/broadcast', requireRole('admin'), (req, res) => {
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
  const target = ['ALL', 'USERS', 'DRIVERS'].includes(req.body?.target) ? req.body.target : 'ALL';
  if (!title || !body) {
    res.status(400).json({ error: 'Broadcast title and message are required.' });
    return;
  }
  broadcastsList.unshift({
    id: `BRD-${crypto.randomInt(200, 999)}`,
    title,
    body,
    target,
    createdAt: new Date().toISOString(),
  });
  broadcastEvent('state_update');
  res.json(getAdminState());
});

app.post('/api/admin/sos/:alertId/resolve', requireRole('admin'), (req, res) => {
  const alert = sosAlerts.find((a) => a.id === req.params.alertId);
  if (alert) {
    const nowIso = new Date().toISOString();
    alert.status = 'RESOLVED';
    alert.lastUpdatedAt = nowIso;
    if (alert.policeDispatch) {
      alert.policeDispatch.status = 'RESOLVED';
      alert.policeDispatch.lastSyncedAt = nowIso;
    }
    resolveAdminNotificationsBy((n) => n.category === 'SOS' && n.sosId === alert.id);
    broadcastEvent('sos_location', { alert });
  }
  broadcastEvent('state_update');
  res.json(getAdminState());
});

app.post('/api/admin/notifications/:notificationId/read', requireRole('admin'), (req, res) => {
  const notif = adminNotifications.find((n) => n.id === req.params.notificationId);
  if (!notif) {
    res.status(404).json({ error: 'Notification not found.' });
    return;
  }
  notif.read = true;
  broadcastEvent('state_update');
  res.json(getAdminState());
});

app.post('/api/admin/notifications/read-all', requireRole('admin'), (_req, res) => {
  for (const n of adminNotifications) {
    n.read = true;
  }
  broadcastEvent('state_update');
  res.json(getAdminState());
});

app.post('/api/admin/notifications/clear-resolved', requireRole('admin'), (_req, res) => {
  for (let i = adminNotifications.length - 1; i >= 0; i -= 1) {
    if (adminNotifications[i].read || adminNotifications[i].resolved) {
      adminNotifications.splice(i, 1);
    }
  }
  broadcastEvent('state_update');
  res.json(getAdminState());
});

app.post('/api/admin/complaints/:complaintId/reply', requireRole('admin'), (req, res) => {
  const cmp = complaintsList.find((c) => c.id === req.params.complaintId);
  if (!cmp) {
    res.status(404).json({ error: 'Complaint not found.' });
    return;
  }
  const reply = typeof req.body?.reply === 'string' ? req.body.reply.trim().slice(0, 800) : '';
  if (!reply) {
    res.status(400).json({ error: 'Reply message is required.' });
    return;
  }
  const requestedStatus = req.body?.status;
  cmp.adminReply = reply;
  cmp.status =
    requestedStatus === 'RESOLVED'
      ? 'RESOLVED'
      : requestedStatus === 'OPEN'
        ? 'OPEN'
        : 'IN_REVIEW';
  cmp.updatedAt = new Date().toISOString();
  broadcastEvent('state_update');
  res.json(getAdminState());
});

app.post('/api/admin/complaints/:complaintId/resolve', requireRole('admin'), (req, res) => {
  const cmp = complaintsList.find((c) => c.id === req.params.complaintId);
  if (cmp) {
    const reply = typeof req.body?.reply === 'string' ? req.body.reply.trim().slice(0, 800) : '';
    if (reply) cmp.adminReply = reply;
    cmp.status = 'RESOLVED';
    cmp.updatedAt = new Date().toISOString();
    resolveAdminNotificationsBy((n) => n.id === `notif-cmp-${cmp.id}`);
  }
  broadcastEvent('state_update');
  res.json(getAdminState());
});

app.post('/api/admin/support/reply', requireRole('admin'), async (req, res) => {
  const userId = typeof req.body?.userId === 'string' ? req.body.userId.trim() : '';
  const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 800) : '';
  const viaWhatsApp = req.body?.viaWhatsApp !== false;
  if (!userId || !text) {
    res.status(400).json({ error: 'User ID and reply text are required.' });
    return;
  }
  const user = findUserById(userId);
  if (!user) {
    res.status(404).json({ error: 'Customer not found.' });
    return;
  }
  let waRecord: WhatsAppMessageRecord | null = null;
  if (viaWhatsApp) {
    waRecord = await sendWhatsAppCloudMessage({
      toPhone: user.phone,
      text,
      partyRole: 'user',
      partyId: user.id,
      partyName: user.name,
      category: 'SUPPORT_247',
      source: 'admin_console',
    });
  }
  const thread = getUserSupportThread(userId);
  thread.push({
    id: `usup-adm-${Date.now()}`,
    senderRole: 'support',
    senderName: 'YATRA 24/7 Support',
    type: 'text',
    text,
    channel: viaWhatsApp ? 'whatsapp' : 'in_app',
    whatsappStatus: waRecord?.deliveryStatus,
    timestamp: new Date().toISOString(),
  });
  broadcastEvent('state_update');
  res.json(getAdminState());
});

app.post('/api/admin/whatsapp/config', requireRole('admin'), (req, res) => {
  const rawNumber = typeof req.body?.businessNumber === 'string' ? req.body.businessNumber.trim() : '';
  if (rawNumber) {
    const digits = rawNumber.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 15) {
      res.status(400).json({ error: 'Enter a valid WhatsApp Business phone number with country code.' });
      return;
    }
    whatsappRuntimeConfig.businessNumber = rawNumber.slice(0, 24);
  }
  if (typeof req.body?.phoneNumberId === 'string') {
    const rawId = req.body.phoneNumberId.trim();
    if (rawId === '') {
      whatsappRuntimeConfig.phoneNumberId = '';
    } else if (!/^[a-zA-Z0-9_-]{5,40}$/.test(rawId)) {
      res.status(400).json({ error: 'Enter a valid Meta WhatsApp Phone Number ID (digits/ID from Meta App Dashboard).' });
      return;
    } else {
      whatsappRuntimeConfig.phoneNumberId = rawId;
    }
  }
  if (req.body?.clearAccessToken === true) {
    whatsappRuntimeConfig.accessToken = '';
  } else if (typeof req.body?.accessToken === 'string' && req.body.accessToken.trim().length > 0) {
    const tok = req.body.accessToken.trim();
    if (tok.length < 10) {
      res.status(400).json({ error: 'WhatsApp Cloud API access token appears too short.' });
      return;
    }
    whatsappRuntimeConfig.accessToken = tok.slice(0, 512);
  }
  if (req.body?.clearVerifyToken === true) {
    whatsappRuntimeConfig.verifyToken = '';
  } else if (typeof req.body?.verifyToken === 'string' && req.body.verifyToken.trim().length > 0) {
    whatsappRuntimeConfig.verifyToken = req.body.verifyToken.trim().slice(0, 128);
  }
  if (req.body?.clearAppSecret === true) {
    whatsappRuntimeConfig.appSecret = '';
  } else if (typeof req.body?.appSecret === 'string' && req.body.appSecret.trim().length > 0) {
    whatsappRuntimeConfig.appSecret = req.body.appSecret.trim().slice(0, 128);
  }
  if (typeof req.body?.autoSyncCustomerSupport === 'boolean') {
    whatsappRuntimeConfig.autoSyncCustomerSupport = req.body.autoSyncCustomerSupport;
  }
  if (typeof req.body?.autoSyncDriverSupport === 'boolean') {
    whatsappRuntimeConfig.autoSyncDriverSupport = req.body.autoSyncDriverSupport;
  }
  if (typeof req.body?.autoSyncSosAlerts === 'boolean') {
    whatsappRuntimeConfig.autoSyncSosAlerts = req.body.autoSyncSosAlerts;
  }
  whatsappRuntimeConfig.otpEnabled = true;
  if (typeof req.body?.requireRegistrationOtp === 'boolean') {
    whatsappRuntimeConfig.requireRegistrationOtp = req.body.requireRegistrationOtp;
  }
  if (typeof req.body?.adminDemoOtpEnabled === 'boolean') {
    whatsappRuntimeConfig.adminDemoOtpEnabled = req.body.adminDemoOtpEnabled;
  }
  if (typeof req.body?.otpTemplateName === 'string') {
    const cleanedTemplate = req.body.otpTemplateName.trim().replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 64);
    whatsappRuntimeConfig.otpTemplateName = cleanedTemplate;
  }
  if (
    req.body?.otpTemplateLanguage === 'en_US' ||
    req.body?.otpTemplateLanguage === 'en' ||
    req.body?.otpTemplateLanguage === 'hi'
  ) {
    whatsappRuntimeConfig.otpTemplateLanguage = req.body.otpTemplateLanguage;
  }
  if (typeof req.body?.otpTemplateIncludeButton === 'boolean') {
    whatsappRuntimeConfig.otpTemplateIncludeButton = req.body.otpTemplateIncludeButton;
  }
  if (req.body?.otpCodeLength === 4 || req.body?.otpCodeLength === 6) {
    whatsappRuntimeConfig.otpCodeLength = req.body.otpCodeLength;
  }
  if (req.body?.otpExpiryMinutes !== undefined) {
    const exp = Number(req.body.otpExpiryMinutes);
    if (Number.isFinite(exp) && exp >= 2 && exp <= 15) {
      whatsappRuntimeConfig.otpExpiryMinutes = Math.round(exp);
    }
  }
  if (typeof req.body?.webhookEnabled === 'boolean') {
    whatsappRuntimeConfig.webhookEnabled = req.body.webhookEnabled;
  }
  if (typeof req.body?.webhookPath === 'string') {
    const rawPath = req.body.webhookPath.trim();
    const normalizedPath = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
    if (!/^\/api\/webhooks\/[a-zA-Z0-9_-]{2,48}$/.test(normalizedPath)) {
      res.status(400).json({
        error: 'Webhook path must start with /api/webhooks/ followed by 2–48 letters, numbers, hyphens, or underscores.',
      });
      return;
    }
    whatsappRuntimeConfig.webhookPath = normalizedPath;
  }
  if (typeof req.body?.webhookCallbackUrl === 'string') {
    const rawUrl = req.body.webhookCallbackUrl.trim();
    if (rawUrl === '') {
      whatsappRuntimeConfig.webhookCallbackUrl = '';
    } else {
      try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
          res.status(400).json({ error: 'Callback URL must start with https:// or http://.' });
          return;
        }
        whatsappRuntimeConfig.webhookCallbackUrl = rawUrl.slice(0, 240);
      } catch {
        res.status(400).json({ error: 'Enter a valid Webhook Callback URL (e.g. https://your-domain/api/webhooks/whatsapp).' });
        return;
      }
    }
  }
  if (typeof req.body?.requireWebhookSignature === 'boolean') {
    whatsappRuntimeConfig.requireWebhookSignature = req.body.requireWebhookSignature;
  }
  if (Array.isArray(req.body?.webhookFields)) {
    const allowedFields = ['messages', 'statuses', 'message_template_status_update'];
    const filtered = (req.body.webhookFields as unknown[])
      .filter((f): f is string => typeof f === 'string' && allowedFields.includes(f));
    whatsappRuntimeConfig.webhookFields = filtered.length > 0 ? Array.from(new Set(filtered)) : ['messages'];
  }
  if (typeof req.body?.webhookAutoReplyEnabled === 'boolean') {
    whatsappRuntimeConfig.webhookAutoReplyEnabled = req.body.webhookAutoReplyEnabled;
  }
  if (typeof req.body?.webhookCustomerAutoReplyText === 'string' && req.body.webhookCustomerAutoReplyText.trim()) {
    whatsappRuntimeConfig.webhookCustomerAutoReplyText = req.body.webhookCustomerAutoReplyText.trim().slice(0, 400);
  }
  if (typeof req.body?.webhookDriverAutoReplyText === 'string' && req.body.webhookDriverAutoReplyText.trim()) {
    whatsappRuntimeConfig.webhookDriverAutoReplyText = req.body.webhookDriverAutoReplyText.trim().slice(0, 400);
  }
  if (typeof req.body?.adminWhatsAppPhone === 'string') {
    const adminPhone = req.body.adminWhatsAppPhone.trim();
    if (adminPhone === '') {
      whatsappRuntimeConfig.adminWhatsAppPhone = '';
    } else {
      const digits = adminPhone.replace(/\D/g, '');
      if (digits.length < 10 || digits.length > 15) {
        res.status(400).json({ error: 'Enter a valid Admin WhatsApp phone number with country code.' });
        return;
      }
      whatsappRuntimeConfig.adminWhatsAppPhone = adminPhone.slice(0, 24);
    }
  }
  if (typeof req.body?.adminOtpEmail === 'string') {
    const rawAdminOtpEmail = req.body.adminOtpEmail.trim();
    if (rawAdminOtpEmail === '') {
      whatsappRuntimeConfig.adminOtpEmail = '';
    } else {
      if (!isValidEmailAddress(rawAdminOtpEmail)) {
        res.status(400).json({ error: 'Enter a valid Admin OTP email address.' });
        return;
      }
      whatsappRuntimeConfig.adminOtpEmail = normalizeEmail(rawAdminOtpEmail);
    }
  }
  broadcastEvent('state_update');
  res.json(getAdminState());
});

app.post('/api/admin/whatsapp/test-webhook', requireRole('admin'), (_req, res) => {
  if (!whatsappRuntimeConfig.webhookEnabled) {
    res.json({
      ok: false,
      status: 'PAUSED',
      message: `Webhook endpoint ${whatsappRuntimeConfig.webhookPath} is currently paused.`,
    });
    return;
  }
  if (!whatsappRuntimeConfig.verifyToken.trim()) {
    res.json({
      ok: false,
      status: 'VERIFY_TOKEN_MISSING',
      message: `Set a Webhook Verify Token first so Meta hub.mode=subscribe challenge passes on ${whatsappRuntimeConfig.webhookPath}.`,
    });
    return;
  }
  if (whatsappRuntimeConfig.requireWebhookSignature && !whatsappRuntimeConfig.appSecret.trim()) {
    res.json({
      ok: false,
      status: 'APP_SECRET_MISSING',
      message: 'Strict HMAC Signature verification is enabled, but Meta App Secret is not set.',
    });
    return;
  }
  const nowIso = new Date().toISOString();
  whatsappRuntimeConfig.lastWebhookVerifyAt = nowIso;
  broadcastEvent('state_update');
  res.json({
    ok: true,
    status: 'READY',
    message: `Webhook ready on ${whatsappRuntimeConfig.webhookPath} · Verify Token SET (${whatsappRuntimeConfig.webhookFields.join(', ')}) · ${
      whatsappRuntimeConfig.appSecret.trim() ? 'HMAC SHA-256 Active' : 'HMAC Optional'
    }.`,
    state: getAdminState(),
  });
});

app.post('/api/admin/whatsapp/verify-connection', requireRole('admin'), async (_req, res) => {
  const token = whatsappRuntimeConfig.accessToken.trim();
  const phoneNumberId = whatsappRuntimeConfig.phoneNumberId.trim();
  if (!token || !phoneNumberId) {
    res.json({
      ok: false,
      status: 'LOCAL_RELAY',
      message: 'Local 24/7 Relay active. Add Access Token & Phone Number ID above to verify live Meta Cloud API connection.',
    });
    return;
  }
  try {
    const resp = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}?fields=display_phone_number,verified_name,quality_rating`,
      {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(5000),
      }
    );
    const data = (await resp.json()) as {
      display_phone_number?: string;
      verified_name?: string;
      quality_rating?: string;
      error?: { message?: string };
    };
    if (!resp.ok) {
      res.status(400).json({
        ok: false,
        status: 'ERROR',
        message: data.error?.message || `Meta Graph API returned HTTP ${resp.status}`,
      });
      return;
    }
    if (data.display_phone_number) {
      whatsappRuntimeConfig.businessNumber = data.display_phone_number;
      broadcastEvent('state_update');
    }
    res.json({
      ok: true,
      status: 'CONNECTED',
      displayPhoneNumber: data.display_phone_number,
      verifiedName: data.verified_name,
      qualityRating: data.quality_rating,
      message: `Connected to Meta WhatsApp Cloud API (${data.verified_name || data.display_phone_number || phoneNumberId}).`,
    });
  } catch {
    res.status(502).json({
      ok: false,
      status: 'ERROR',
      message: 'Network error reaching Meta Graph API.',
    });
  }
});

app.post('/api/admin/whatsapp/test-otp', requireRole('admin'), async (req, res) => {
  const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
  const digits = normalizePhoneLast10(phone);
  if (digits.length < 10) {
    res.status(400).json({ error: 'Enter a valid 10-digit WhatsApp number to send a test OTP.' });
    return;
  }

  const otpLength = whatsappRuntimeConfig.otpCodeLength;
  const minVal = otpLength === 6 ? 100000 : 1000;
  const maxVal = otpLength === 6 ? 999999 : 9999;
  const code = String(crypto.randomInt(minVal, maxVal + 1));

  const waRecord = await sendWhatsAppOtpMessage({
    toPhone: phone,
    code,
    expiryMinutes: whatsappRuntimeConfig.otpExpiryMinutes,
    partyRole: 'unknown',
    partyName: 'WhatsApp OTP Test',
    source: 'admin_console',
  });

  broadcastEvent('state_update');
  res.json({
    ok: waRecord.deliveryStatus !== 'FAILED',
    deliveryStatus: waRecord.deliveryStatus,
    wamid: waRecord.wamid,
    maskedTarget: maskPhoneNumber(phone),
    ...(waRecord.errorDetail ? { errorDetail: waRecord.errorDetail } : {}),
    ...(waRecord.deliveryStatus === 'QUEUED_LOCAL_RELAY' ? { previewCode: code } : {}),
    state: getAdminState(),
  });
});

app.post('/api/admin/whatsapp/send', requireRole('admin'), async (req, res) => {
  const partyRoleRaw = req.body?.partyRole;
  const partyRole: 'user' | 'driver' = partyRoleRaw === 'driver' ? 'driver' : 'user';
  const partyId = typeof req.body?.partyId === 'string' ? req.body.partyId.trim() : '';
  const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 800) : '';
  const rawCategory = typeof req.body?.category === 'string' ? req.body.category : 'SUPPORT_247';
  const validCats: WhatsAppMessageRecord['category'][] = [
    'SUPPORT_247',
    'COMPLAINT',
    'SOS_ALERT',
    'KYC_UPDATE',
    'RIDE_TRACKING',
    'DAILY_PASS',
  ];
  const category: WhatsAppMessageRecord['category'] = validCats.includes(rawCategory as WhatsAppMessageRecord['category'])
    ? (rawCategory as WhatsAppMessageRecord['category'])
    : 'SUPPORT_247';

  if (!partyId || !text) {
    res.status(400).json({ error: 'Recipient ID and WhatsApp message text are required.' });
    return;
  }

  const nowIso = new Date().toISOString();
  if (partyRole === 'driver') {
    const drv = driversList.find((d) => d.id === partyId);
    if (!drv) {
      res.status(404).json({ error: 'Driver not found.' });
      return;
    }
    const waRecord = await sendWhatsAppCloudMessage({
      toPhone: drv.phone,
      text,
      partyRole: 'driver',
      partyId: drv.id,
      partyName: drv.name,
      category,
      source: 'admin_console',
    });
    const thread = getDriverSupportThread(drv.id);
    thread.push({
      id: `wa-adm-drv-${Date.now()}`,
      senderRole: 'support',
      senderName: 'YATRA WhatsApp 24/7 Desk',
      type: 'text',
      text,
      channel: 'whatsapp',
      whatsappStatus: waRecord.deliveryStatus,
      timestamp: nowIso,
    });
  } else {
    const user = usersList.find((u) => u.id === partyId);
    if (!user) {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }
    const waRecord = await sendWhatsAppCloudMessage({
      toPhone: user.phone,
      text,
      partyRole: 'user',
      partyId: user.id,
      partyName: user.name,
      category,
      source: 'admin_console',
    });
    const thread = getUserSupportThread(user.id);
    thread.push({
      id: `wa-adm-usr-${Date.now()}`,
      senderRole: 'support',
      senderName: 'YATRA WhatsApp 24/7 Desk',
      type: 'text',
      text,
      channel: 'whatsapp',
      whatsappStatus: waRecord.deliveryStatus,
      timestamp: nowIso,
    });
  }

  broadcastEvent('state_update');
  res.json(getAdminState());
});

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

app.get('/api/admin/report.csv', requireRole('admin'), (_req, res) => {
  const header = 'RideID,Rider,Captain,Vehicle,Pickup,Drop,DistanceKm,FareINR,CaptainPayoutINR,Payment,Status,CreatedAt\n';
  const rows = ridesList
    .map((r) =>
      [
        escapeCsvCell(r.id),
        escapeCsvCell(r.riderName),
        escapeCsvCell(r.driverName || 'Unassigned'),
        escapeCsvCell(r.vehicleType),
        escapeCsvCell(r.pickup.label),
        escapeCsvCell(r.drop.label),
        r.distanceKm,
        r.fare,
        r.driverPayout,
        escapeCsvCell(r.paymentMethod),
        escapeCsvCell(r.status),
        escapeCsvCell(r.createdAt),
      ].join(',')
    )
    .join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="yatra-operations-report.csv"');
  res.send(header + rows);
});

// Deny-by-default catch-all for any undefined /api/* endpoint
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// ---------- Vite Dev / Production Static Serving ----------

async function startServer() {
  const distPath = path.resolve(__dirname, 'dist');
  const distIndexPath = path.join(distPath, 'index.html');
  const isProdStart =
    process.env.NODE_ENV === 'production' ||
    (process.env.npm_lifecycle_event === 'start' && fs.existsSync(distIndexPath));

  if (!isProdStart) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(distIndexPath);
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`YATRA unified server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start YATRA server:', err);
  process.exit(1);
});
