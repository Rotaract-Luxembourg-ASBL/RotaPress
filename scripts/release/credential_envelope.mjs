import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/*
 * Encryption of saved provider credentials (AES-256-GCM, "v1.<iv>.<tag>.<data>"),
 * shared by the website (CredentialCipher.ts) and the release scripts: the
 * installer and the update task store and read the club's email account with the
 * installation's INTEGRATION_ENCRYPTION_KEY. The scope (organization and stable
 * record identifier) is authenticated, so a value cannot be moved to another row.
 * Node built-ins only: a release copies this file beside the other scripts.
 */

export const encryptionKeyPattern = /^[a-f0-9]{64}$/iu;

/** Thrown for a missing key or an unreadable value; never carries the value. */
export class CredentialError extends Error {
  /** @param {"ENCRYPTION_UNAVAILABLE" | "CREDENTIAL_UNREADABLE"} code */
  constructor(code) {
    super(code);
    this.code = code;
  }
}

/** @param {string | undefined} keyHex */
const keyBytes = (keyHex) => {
  if (!keyHex || !encryptionKeyPattern.test(keyHex)) throw new CredentialError("ENCRYPTION_UNAVAILABLE");
  return Buffer.from(keyHex, "hex");
};

/**
 * @param {string | undefined} keyHex
 * @param {string} value
 * @param {string} scope
 * @returns {string}
 */
export function sealCredential(keyHex, value, scope) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyBytes(keyHex), iv);
  cipher.setAAD(Buffer.from(scope));
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return ["v1", iv.toString("hex"), cipher.getAuthTag().toString("hex"), encrypted.toString("hex")].join(".");
}

/**
 * @param {string | undefined} keyHex
 * @param {string} envelope
 * @param {string} scope
 * @returns {string}
 */
export function openCredential(keyHex, envelope, scope) {
  const key = keyBytes(keyHex);
  try {
    const [version, iv, tag, ciphertext, extra] = String(envelope).split(".");
    if (
      version !== "v1" ||
      extra !== undefined ||
      !/^[a-f0-9]{24}$/u.test(iv ?? "") ||
      !/^[a-f0-9]{32}$/u.test(tag ?? "") ||
      !/^(?:[a-f0-9]{2}){16,512}$/u.test(ciphertext ?? "")
    )
      throw new Error("Invalid envelope");
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "hex"));
    decipher.setAAD(Buffer.from(scope));
    decipher.setAuthTag(Buffer.from(tag, "hex"));
    return Buffer.concat([decipher.update(Buffer.from(ciphertext, "hex")), decipher.final()]).toString("utf8");
  } catch {
    throw new CredentialError("CREDENTIAL_UNREADABLE");
  }
}

/**
 * The authenticated scope of an email account's password or key. An account
 * saved before the club exists (by the installer) has no organization yet; owner
 * setup seals it again for the new club.
 * @param {string | null} organizationId
 * @param {string} id
 */
export const emailSecretScope = (organizationId, id) =>
  organizationId ? `email:${organizationId}:${id}` : `email:installation:${id}`;

/**
 * @param {string | undefined} keyHex
 * @param {string} secret
 * @param {string | null} organizationId
 * @param {string} id
 */
export const sealEmailSecret = (keyHex, secret, organizationId, id) =>
  sealCredential(keyHex, JSON.stringify({ value: secret, purpose: "email" }), emailSecretScope(organizationId, id));

/**
 * @param {string | undefined} keyHex
 * @param {string} envelope
 * @param {string | null} organizationId
 * @param {string} id
 * @returns {string}
 */
export function openEmailSecret(keyHex, envelope, organizationId, id) {
  let parsed;
  try {
    parsed = JSON.parse(openCredential(keyHex, envelope, emailSecretScope(organizationId, id)));
  } catch (error) {
    if (error instanceof CredentialError) throw error;
    throw new CredentialError("CREDENTIAL_UNREADABLE");
  }
  const value = parsed?.value;
  if (
    parsed?.purpose !== "email" ||
    Object.keys(parsed).length !== 2 ||
    typeof value !== "string" ||
    value.length < 1 ||
    value.length > 256
  )
    throw new CredentialError("CREDENTIAL_UNREADABLE");
  return value;
}
