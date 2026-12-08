import { z } from "zod";

/** 16 random bytes as base64url: the opaque reference a booking's QR code carries. */
export const checkInCodeSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{22}$/, "This code is not recognised.");

export const checkInListSchema = z.strictObject({
  since: z.string().regex(/^[0-9a-f]{16}$/).optional(),
  search: z.string().trim().max(200).optional(),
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
export type CheckInList = CheckInCounts & {
  revision: string;
  unchanged: false;
  attendees: CheckInAttendee[];
  /** True when more people match than the list returns. */
  limited: boolean;
};
export type CheckInUnchanged = { revision: string; unchanged: true };
export type CheckInMarked = CheckInCounts & { attendee: CheckInAttendee };
