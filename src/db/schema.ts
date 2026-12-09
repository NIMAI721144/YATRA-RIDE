import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  name: text('name').notNull(),
  phone: text('phone').notNull().default(''),
  homeCity: text('home_city').notNull().default('Kolkata, West Bengal'),
  walletBalance: integer('wallet_balance').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const rides = pgTable('rides', {
  id: serial('id').primaryKey(),
  rideCode: text('ride_code').notNull().unique(),
  userId: integer('user_id')
    .references(() => users.id)
    .notNull(),
  driverId: text('driver_id'),
  vehicleType: text('vehicle_type').notNull(),
  pickupLabel: text('pickup_label').notNull(),
  dropLabel: text('drop_label').notNull(),
  distanceKm: doublePrecision('distance_km').notNull().default(0),
  fare: integer('fare').notNull(),
  paymentMethod: text('payment_method').notNull(),
  status: text('status').notNull(),
  rating: integer('rating'),
  tipAmount: integer('tip_amount').notNull().default(0),
  feedbackTag: text('feedback_tag'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const fareSettings = pgTable('fare_settings', {
  id: serial('id').primaryKey(),
  key: text('key').notNull().unique(),
  bikeBase: integer('bike_base').notNull(),
  bikePerKm: integer('bike_per_km').notNull(),
  totoBase: integer('toto_base').notNull(),
  totoPerKm: integer('toto_per_km').notNull(),
  carBase: integer('car_base').notNull(),
  carPerKm: integer('car_per_km').notNull(),
  parcelBase: integer('parcel_base').notNull(),
  parcelPerKm: integer('parcel_per_km').notNull(),
  noSurge: boolean('no_surge').notNull().default(true),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  rides: many(rides),
}));

export const ridesRelations = relations(rides, ({ one }) => ({
  rider: one(users, {
    fields: [rides.userId],
    references: [users.id],
  }),
}));
