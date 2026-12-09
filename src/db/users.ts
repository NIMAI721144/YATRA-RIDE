import { desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { fareSettings, rides, users } from './schema.ts';
import type { FareConfig, RideRecord } from '../types.ts';

export async function getOrCreateUser(params: {
  uid: string;
  email: string;
  name?: string;
  phone?: string;
  homeCity?: string;
  walletBalance?: number;
}) {
  try {
    const now = new Date();
    const result = await db
      .insert(users)
      .values({
        uid: params.uid,
        email: params.email,
        name: params.name || params.email.split('@')[0] || 'YATRA Rider',
        phone: params.phone ?? '',
        homeCity: params.homeCity ?? 'Kolkata, West Bengal',
        walletBalance: params.walletBalance ?? 0,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: params.email,
          ...(params.name ? { name: params.name } : {}),
          ...(params.phone !== undefined ? { phone: params.phone } : {}),
          ...(params.homeCity ? { homeCity: params.homeCity } : {}),
          ...(params.walletBalance !== undefined ? { walletBalance: params.walletBalance } : {}),
          updatedAt: now,
        },
      })
      .returning();

    return result[0];
  } catch (error) {
    console.error('Database query failed (getOrCreateUser):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getUserRidesByUid(uid: string) {
  try {
    return await db
      .select({
        ride: rides,
      })
      .from(rides)
      .innerJoin(users, eq(rides.userId, users.id))
      .where(eq(users.uid, uid))
      .orderBy(desc(rides.createdAt))
      .limit(50);
  } catch (error) {
    console.error('Database query failed (getUserRidesByUid):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function upsertRideRecord(userUid: string, email: string, name: string, ride: RideRecord) {
  try {
    const userRow = await getOrCreateUser({
      uid: userUid,
      email,
      name,
      phone: ride.riderPhone,
    });
    const now = new Date();
    const result = await db
      .insert(rides)
      .values({
        rideCode: ride.id,
        userId: userRow.id,
        driverId: ride.driverId,
        vehicleType: ride.vehicleType,
        pickupLabel: ride.pickup.label.slice(0, 200),
        dropLabel: ride.drop.label.slice(0, 200),
        distanceKm: Number(ride.distanceKm || 0),
        fare: Math.round(Number(ride.fare || 0)),
        paymentMethod: ride.paymentMethod,
        status: ride.status,
        rating: ride.rating ?? null,
        tipAmount: Math.round(Number(ride.tipAmount || 0)),
        feedbackTag: ride.feedbackTag ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: rides.rideCode,
        set: {
          driverId: ride.driverId,
          status: ride.status,
          rating: ride.rating ?? null,
          tipAmount: Math.round(Number(ride.tipAmount || 0)),
          feedbackTag: ride.feedbackTag ?? null,
          updatedAt: now,
        },
      })
      .returning();

    return result[0];
  } catch (error) {
    console.error('Database query failed (upsertRideRecord):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function upsertFareSettings(fares: FareConfig) {
  try {
    const now = new Date();
    const result = await db
      .insert(fareSettings)
      .values({
        key: 'active',
        bikeBase: fares.bikeBase,
        bikePerKm: fares.bikePerKm,
        totoBase: fares.totoBase,
        totoPerKm: fares.totoPerKm,
        carBase: fares.carBase,
        carPerKm: fares.carPerKm,
        parcelBase: fares.parcelBase,
        parcelPerKm: fares.parcelPerKm,
        noSurge: fares.noSurge,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: fareSettings.key,
        set: {
          bikeBase: fares.bikeBase,
          bikePerKm: fares.bikePerKm,
          totoBase: fares.totoBase,
          totoPerKm: fares.totoPerKm,
          carBase: fares.carBase,
          carPerKm: fares.carPerKm,
          parcelBase: fares.parcelBase,
          parcelPerKm: fares.parcelPerKm,
          noSurge: fares.noSurge,
          updatedAt: now,
        },
      })
      .returning();

    return result[0];
  } catch (error) {
    console.error('Database query failed (upsertFareSettings):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getActiveFareSettings() {
  try {
    const rows = await db
      .select()
      .from(fareSettings)
      .where(eq(fareSettings.key, 'active'))
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database query failed (getActiveFareSettings):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}
