import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  auth,
  BLUEPRINT_LIMITS,
  db,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import type { FareConfig, RideRecord, UserProfile, VehicleType } from '../types';

const syncedRideFingerprints = new Map<string, string>();
let lastSyncedProfileFingerprint = '';

function sanitizeText(value: string | undefined | null, fallback: string, maxLen: number): string {
  const cleaned = (value ?? '').trim().slice(0, maxLen);
  return cleaned.length > 0 ? cleaned : fallback.slice(0, maxLen);
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function isValidBlueprintId(value: string, maxLength: number): boolean {
  return value.length >= 1 && value.length <= maxLength && BLUEPRINT_LIMITS.idRegex.test(value);
}

export interface CloudSavedRideSummary {
  id: string;
  vehicleType: VehicleType;
  pickupLabel: string;
  dropLabel: string;
  distanceKm: number;
  fare: number;
  paymentMethod: 'upi' | 'cash' | 'wallet';
  status: string;
  rating?: number;
  feedbackTag?: string;
}

export async function syncUserProfileToFirestore(
  userProfile: UserProfile,
  preferredVehicle: VehicleType
): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.emailVerified) return;
  const uid = currentUser.uid;
  if (!isValidBlueprintId(uid, BLUEPRINT_LIMITS.uidMaxLength)) return;

  const displayName = sanitizeText(
    userProfile.name || currentUser.displayName,
    'YATRA Rider',
    BLUEPRINT_LIMITS.displayNameMaxLength
  );
  const homeCity = sanitizeText(
    userProfile.homeLocation?.label,
    'Kolkata, West Bengal',
    BLUEPRINT_LIMITS.homeCityMaxLength
  );
  const walletBalanceSnapshot = clampNumber(Number(userProfile.walletBalance || 0), 0, 1000000);

  const email = sanitizeText(
    currentUser.email || userProfile.email,
    'rider@yatra.local',
    BLUEPRINT_LIMITS.emailMaxLength
  );
  const phone = (userProfile.phone ?? '').trim().slice(0, BLUEPRINT_LIMITS.phoneMaxLength);
  const homeLabel = sanitizeText(
    userProfile.homeLocation?.label,
    'Kolkata, West Bengal',
    BLUEPRINT_LIMITS.addressLabelMaxLength
  );
  const officeLabel = sanitizeText(
    userProfile.officeLocation?.label,
    'Work Hub · Kolkata',
    BLUEPRINT_LIMITS.addressLabelMaxLength
  );

  const fingerprint = `${uid}|${displayName}|${homeCity}|${preferredVehicle}|${walletBalanceSnapshot}|${email}|${phone}|${homeLabel}|${officeLabel}`;
  if (fingerprint === lastSyncedProfileFingerprint) return;

  const userPath = `users/${uid}`;
  const userRef = doc(db, 'users', uid);
  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        uid,
        displayName,
        homeCity,
        preferredVehicle,
        walletBalanceSnapshot,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(userRef, {
        displayName,
        homeCity,
        preferredVehicle,
        walletBalanceSnapshot,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }

  const privatePath = `users/${uid}/private/info`;
  const privateRef = doc(db, 'users', uid, 'private', 'info');
  try {
    const privSnap = await getDoc(privateRef);
    if (!privSnap.exists()) {
      await setDoc(privateRef, {
        uid,
        email,
        phone,
        homeLabel,
        officeLabel,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(privateRef, {
        email,
        phone,
        homeLabel,
        officeLabel,
        updatedAt: serverTimestamp(),
      });
    }
    lastSyncedProfileFingerprint = fingerprint;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, privatePath);
  }
}

export async function syncSavedRidesToFirestore(rides: RideRecord[]): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.emailVerified) return;
  const uid = currentUser.uid;
  if (!isValidBlueprintId(uid, BLUEPRINT_LIMITS.uidMaxLength)) return;

  // Enforce quota efficiency: sync only top 5 recent rides and skip unchanged docs
  const bounded = rides.slice(0, 5);
  for (const ride of bounded) {
    const safeId = ride.id.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, BLUEPRINT_LIMITS.shortIdMaxLength);
    if (!isValidBlueprintId(safeId, BLUEPRINT_LIMITS.shortIdMaxLength)) continue;

    const pickupLabel = sanitizeText(ride.pickup?.label, 'Pickup Point', BLUEPRINT_LIMITS.rideLabelMaxLength);
    const dropLabel = sanitizeText(ride.drop?.label, 'Drop Point', BLUEPRINT_LIMITS.rideLabelMaxLength);
    const distanceKm = clampNumber(Number(ride.distanceKm || 0), 0, 5000);
    const fare = clampNumber(Number(ride.fare || 0), 0, 200000);
    const ratingVal =
      typeof ride.rating === 'number' && ride.rating >= 1 && ride.rating <= 5 ? ride.rating : undefined;
    const feedbackTagVal =
      typeof ride.feedbackTag === 'string' && ride.feedbackTag.trim().length > 0
        ? ride.feedbackTag.trim().slice(0, BLUEPRINT_LIMITS.feedbackTagMaxLength)
        : undefined;

    const fp = `${ride.status}|${ratingVal ?? ''}|${feedbackTagVal ?? ''}|${fare}`;
    const cacheKey = `${uid}:${safeId}`;
    if (syncedRideFingerprints.get(cacheKey) === fp) continue;

    const docPath = `users/${uid}/savedRides/${safeId}`;
    const rideRef = doc(db, 'users', uid, 'savedRides', safeId);
    try {
      const existing = await getDoc(rideRef);
      if (!existing.exists()) {
        await setDoc(rideRef, {
          id: safeId,
          ownerId: uid,
          vehicleType: ride.vehicleType,
          pickupLabel,
          dropLabel,
          distanceKm,
          fare,
          paymentMethod: ride.paymentMethod,
          status: ride.status,
          ...(ratingVal !== undefined ? { rating: ratingVal } : {}),
          ...(feedbackTagVal !== undefined ? { feedbackTag: feedbackTagVal } : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        const existingData = existing.data() as { status?: string; rating?: number };
        const isTerminal = existingData.status === 'COMPLETED' || existingData.status === 'CANCELLED';
        if (!isTerminal && existingData.status !== ride.status) {
          await updateDoc(rideRef, {
            status: ride.status,
            updatedAt: serverTimestamp(),
          });
        } else if (
          existingData.status === 'COMPLETED' &&
          ratingVal !== undefined &&
          existingData.rating !== ratingVal
        ) {
          await updateDoc(rideRef, {
            rating: ratingVal,
            ...(feedbackTagVal !== undefined ? { feedbackTag: feedbackTagVal } : {}),
            updatedAt: serverTimestamp(),
          });
        }
      }
      syncedRideFingerprints.set(cacheKey, fp);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, docPath);
    }
  }
}

export async function loadSavedRidesFromFirestore(): Promise<CloudSavedRideSummary[]> {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.emailVerified) return [];
  const uid = currentUser.uid;
  const listPath = `users/${uid}/savedRides`;
  try {
    const q = query(collection(db, 'users', uid, 'savedRides'), where('ownerId', '==', uid), limit(25));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as CloudSavedRideSummary);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, listPath);
  }
}

export async function syncRideFeedbackToFirestore(
  rideId: string,
  rating: number,
  comment: string
): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.emailVerified) return;
  const uid = currentUser.uid;
  const safeRideId = rideId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, BLUEPRINT_LIMITS.shortIdMaxLength);
  if (!isValidBlueprintId(uid, BLUEPRINT_LIMITS.uidMaxLength)) return;
  if (!isValidBlueprintId(safeRideId, BLUEPRINT_LIMITS.shortIdMaxLength)) return;

  const fbId = `fb-${safeRideId}`.slice(0, BLUEPRINT_LIMITS.shortIdMaxLength);
  const fbPath = `users/${uid}/feedback/${fbId}`;
  try {
    const rideSnap = await getDoc(doc(db, 'users', uid, 'savedRides', safeRideId));
    if (!rideSnap.exists()) return;
    const fbRef = doc(db, 'users', uid, 'feedback', fbId);
    const existingFb = await getDoc(fbRef);
    if (existingFb.exists()) return;

    await setDoc(fbRef, {
      id: fbId,
      ownerId: uid,
      rideId: safeRideId,
      rating: clampNumber(rating, 1, 5),
      comment: sanitizeText(comment, 'Great ride experience', BLUEPRINT_LIMITS.feedbackCommentMaxLength),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, fbPath);
  }
}

export async function syncFareTemplateToFirestore(fares: FareConfig): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.emailVerified) return;
  const uid = currentUser.uid;
  if (!isValidBlueprintId(uid, BLUEPRINT_LIMITS.uidMaxLength)) return;

  const path = 'fareTemplates/active';
  const ref = doc(db, 'fareTemplates', 'active');
  try {
    const snap = await getDoc(ref);
    const payload = {
      id: 'active',
      bikeBase: clampNumber(fares.bikeBase, 0, 10000),
      bikePerKm: clampNumber(fares.bikePerKm, 0, 10000),
      totoBase: clampNumber(fares.totoBase, 0, 10000),
      totoPerKm: clampNumber(fares.totoPerKm, 0, 10000),
      carBase: clampNumber(fares.carBase, 0, 10000),
      carPerKm: clampNumber(fares.carPerKm, 0, 10000),
      parcelBase: clampNumber(fares.parcelBase, 0, 10000),
      parcelPerKm: clampNumber(fares.parcelPerKm, 0, 10000),
      noSurge: Boolean(fares.noSurge),
      updatedBy: uid,
      updatedAt: serverTimestamp(),
    };
    if (!snap.exists()) {
      await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
    } else {
      await updateDoc(ref, payload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
