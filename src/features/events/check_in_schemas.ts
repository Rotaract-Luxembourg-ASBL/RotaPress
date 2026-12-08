import { z } from "zod";

/** 16 random bytes as base64url: the opaque reference a booking's QR code carries. */
export const checkInCodeSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{22}$/, "This code is not recognised.");

export const checkInListSchema = z.strictObject({
  since: z.string().regex(/^[0-9a-f]{16}$/).optional(),
  search: z.string().trim().max(200).optional(),
  /** A scanned booking, returned whether or not it is among the listed people. */
  attendee: z.uuid().optional(),
});

export const checkInMarkSchema = z.strictObject({
  arrived: z.boolean(),
});

/** At most this many people come back in one list; search finds the rest. */
export const checkInListLimit = 2000;

export type CheckInAttendee = {
  id: string;
  name: string;
  email: string;
  arrivedAt: string | null;
  arrivedBy: string | null;
};
export type CheckInCounts = { expected: number; arrived: number };
/** A scanned booking of this event; a cancelled one cannot be checked in. */
export type CheckInScanned = { attendee: CheckInAttendee; cancelled: boolean };
export type CheckInList = CheckInCounts & {
  revision: string;
  unchanged: false;
  attendees: CheckInAttendee[];
  /** True when more people match than the list returns. */
  limited: boolean;
  /** Present when an attendee was asked for; null when it is not this event's. */
  scanned?: CheckInScanned | null;
};
export type CheckInUnchanged = { revision: string; unchanged: true };
export type CheckInMarked = CheckInCounts & { attendee: CheckInAttendee };
