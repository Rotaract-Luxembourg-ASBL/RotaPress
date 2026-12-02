import { z } from "zod";
import { isSafeLink } from "../../core/safe-link";
import { assetId, block, shortText, text } from "./block_fields";

/** IBAN lengths for the SEPA countries a Luxembourg club is likely to bank with. */
const ibanLengths: Record<string, number> = Object.fromEntries(
  (
    "AD24 AT20 BE16 BG22 CH21 CY28 CZ24 DE22 DK18 EE20 ES24 FI18 FR27 GB22 GI23 " +
    "GR27 HR21 HU28 IE22 IS26 IT27 LI21 LT20 LU20 LV21 MC27 MT31 NL18 NO15 PL28 " +
    "PT25 RO24 SE24 SI19 SK24 SM27 VA22"
  )
    .split(" ")
    .map((entry) => [entry.slice(0, 2), Number(entry.slice(2))]),
);

export function compactIban(value: string): string {
  return value.replace(/\s+/gu, "").toUpperCase();
}

/** Format and mod-97 check digits (ISO 13616). Spaces and lower case are accepted. */
export function isValidIban(value: string): boolean {
  const iban = compactIban(value);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/u.test(iban)) return false;
  const length = ibanLengths[iban.slice(0, 2)];
  if (length && iban.length !== length) return false;
  const digits = [...(iban.slice(4) + iban.slice(0, 4))]
    .map((character) =>
      /\d/u.test(character) ? character : String(character.charCodeAt(0) - 55),
    )
    .join("");
  let remainder = 0;
  for (const digit of digits) remainder = (remainder * 10 + Number(digit)) % 97;
  return remainder === 1;
}

/** "LU280019400644750000" → "LU28 0019 4006 4475 0000". */
export function formatIban(value: string): string {
  return compactIban(value).replace(/(.{4})(?=.)/gu, "$1 ");
}

export const isValidBic = (value: string) =>
  /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/u.test(
    value.trim().toUpperCase(),
  );

/** A fundraising page on another secure website, or a page of this website. */
export function isDonationLink(value: string): boolean {
  if (!value) return true;
  if (!isSafeLink(value)) return false;
  return value.startsWith("/") || value.startsWith("#")
    ? true
    : value.startsWith("https://");
}

export const donateBlockSchema = block("Donate", {
  title: shortText,
  text,
  impact: shortText,
  showBank: z.boolean(),
  accountHolder: z.string().max(140),
  iban: z
    .string()
    .max(42)
    .refine(
      (value) => !value.trim() || isValidIban(value),
      "Check the IBAN: the letters and numbers do not form a valid account number.",
    ),
  bic: z
    .string()
    .max(14)
    .refine(
      (value) => !value.trim() || isValidBic(value),
      "Check the BIC: it has 8 or 11 letters and numbers, for example BCEELULL.",
    ),
  reference: z.string().max(140),
  showLink: z.boolean(),
  linkLabel: shortText,
  linkHref: z
    .string()
    .max(2_000)
    .refine(
      isDonationLink,
      "Use a secure link starting with https:// or a page of this website.",
    ),
  showQr: z.boolean(),
  qrAssetId: assetId,
  qrCaption: shortText,
});
