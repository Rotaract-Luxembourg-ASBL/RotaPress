/**
 * Emailed sign-in codes. Eight digits keep guessing hard even when a visitor
 * spreads guesses over many accounts: without a trusted proxy the sign-in caps
 * are shared by the whole club, so their size, not one visitor's allowance,
 * bounds the guesses (see visitor-limits.test.ts for the arithmetic).
 */
export const emailCodePolicy = {
  length: 8,
  attempts: 3,
  expiresInSeconds: 300,
} as const;

export const emailCodePattern = new RegExp(
  `^\\d{${emailCodePolicy.length}}$`,
  "u",
);
