import { describe, expect, it, vi } from "vitest";
import {
  DomainError,
  type AuthorizationService,
  type TrustedActor,
} from "@/core/authorization/AuthorizationService";
import { installStatusAudience } from "@/app/install/[[...path]]/install_status_audience";

/*
 * C15 the shared-hosting status page: before the club is set up everyone sees the
 * rows and the new-link form; afterwards strangers and people without an owner or
 * administrator membership see only that the website is installed.
 */

const actor = {
  userId: "user-1",
  email: "someone@club.example.org",
  emailVerified: true,
  sessionId: "s",
  authenticatedAt: new Date(),
  authMethod: "email-otp",
} as TrustedActor;

function authorizationFor(capabilities: string[]) {
  return {
    require: vi.fn(async (_actor: TrustedActor, capability: string) => {
      if (!capabilities.includes(capability))
        throw new DomainError("ACCESS_DENIED", "Not allowed.", 403);
      return {};
    }),
  } as unknown as AuthorizationService;
}

describe("C15 installation status audience", () => {
  it("shows everyone the full status before the club is set up", async () => {
    const authorization = authorizationFor([]);
    expect(await installStatusAudience(false, null, authorization)).toBe("full");
    expect(await installStatusAudience(false, actor, authorization)).toBe("full");
  });

  it("shows anonymous visitors only the minimal page after setup, without asking the database", async () => {
    const authorization = authorizationFor(["settings.manage"]);
    expect(await installStatusAudience(true, null, authorization)).toBe("minimal");
    expect(authorization.require).not.toHaveBeenCalled();
  });

  it("shows signed-in people without owner or administrator access the minimal page", async () => {
    expect(await installStatusAudience(true, actor, authorizationFor(["cms.edit"]))).toBe("minimal");
    expect(await installStatusAudience(true, actor, authorizationFor([]))).toBe("minimal");
  });

  it("shows owners and administrators the full status", async () => {
    expect(await installStatusAudience(true, actor, authorizationFor(["settings.manage", "ownership.manage"]))).toBe("full");
    expect(await installStatusAudience(true, actor, authorizationFor(["settings.manage"]))).toBe("full");
  });

  it("does not hide an unexpected failure as a minimal page", async () => {
    const authorization = {
      require: vi.fn(async () => {
        throw new Error("database down");
      }),
    } as unknown as AuthorizationService;
    await expect(installStatusAudience(true, actor, authorization)).rejects.toThrow("database down");
  });
});
