import "server-only";
import { DomainError } from "../../core/authorization/AuthorizationService";
import {
  encryptionKeyPattern,
  openCredential,
  sealCredential,
} from "../../../scripts/release/credential_envelope.mjs";

/**
 * AES-256-GCM, with the organization and stable connection ID authenticated as AAD.
 * The envelope format is shared with the release scripts (credential_envelope.mjs),
 * which store the email account chosen during installation.
 */
export class CredentialCipher {
  readonly ready: boolean;
  constructor(private readonly keyHex?: string) {
    this.ready = Boolean(keyHex && encryptionKeyPattern.test(keyHex));
  }
  private key() {
    if (!this.ready || !this.keyHex)
      throw new DomainError(
        "ENCRYPTION_UNAVAILABLE",
        "Configure the installation credential encryption key before saving API credentials.",
        409,
      );
    return this.keyHex;
  }
  seal(value: string, scope: string): string {
    return sealCredential(this.key(), value, scope);
  }
  open(envelope: string, scope: string): string {
    const key = this.key();
    try {
      return openCredential(key, envelope, scope);
    } catch {
      throw new DomainError(
        "CREDENTIAL_UNREADABLE",
        "The saved credential could not be decrypted.",
        409,
      );
    }
  }
}
