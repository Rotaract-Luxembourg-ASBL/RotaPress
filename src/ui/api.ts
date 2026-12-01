"use client";

import { useCallback, useEffect, useState } from "react";
import { en } from "@/locales/en";
import type { FeatureFlags } from "@/core/features/feature_catalogue";
import type { ClubProfile, StaffLogin } from "@/core/organization/club_profile";
import type { RecentSignInHours } from "@/core/auth/recent_authentication";
import {
  contentGenerationHeader,
  isContentMutationPath,
} from "@/core/content/content_boundary";

export type ClubSettings = {
  name: string;
  tagline: string;
  description: string;
  locale: string;
  timezone: string;
  accentColor: string;
  profile: ClubProfile;
};

export type AdminSettings = ClubSettings & {
  staffAuthPolicy: "email-or-google" | "google";
  staffLogin: StaffLogin;
  recentSignInHours: RecentSignInHours;
};

export type MembershipStatus =
  "pending" | "approved" | "suspended" | "rejected" | "former";
export type MembershipRole = "owner" | "administrator" | "editor" | "member";

export type CurrentUser = {
  actor: { email: string; name?: string } | null;
  membership: { status: MembershipStatus; role: MembershipRole } | null;
  capabilities: string[];
  features: FeatureFlags;
  installed: boolean;
  setupEmailReady: boolean;
  setupClaimReady: boolean;
  googleConfigured: boolean;
  /** How the club signs in; drives the "Confirm it's you" choices. */
  signIn: { googleOnly: boolean; recentSignInHours: RecentSignInHours };
};

export type Member = {
  id: string;
  version: number;
  name: string;
  email: string;
  status: MembershipStatus;
  role: MembershipRole;
};

export const recentSignInRequiredCode = "RECENT_AUTH_REQUIRED";
/** Fired when the server asks for a recent sign-in; the admin shell offers it. */
export const recentSignInRequiredEvent = "rotapress:recent-sign-in-required";
/** Fired after the person confirmed it's them, so forms can clear the refusal. */
export const recentSignInConfirmedEvent = "rotapress:recent-sign-in-confirmed";

/** An HTTP rejection is distinct from an uncertain network/response failure. */
export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export async function request<T>(
  path: string,
  options?: RequestInit,
): Promise<T> {
  const headers = new Headers(options?.headers);
  if (!headers.has("Content-Type"))
    headers.set("Content-Type", "application/json");
  if (
    options?.method &&
    !["GET", "HEAD"].includes(options.method.toUpperCase()) &&
    isContentMutationPath(path.split("?")[0])
  ) {
    const generation =
      typeof document === "undefined"
        ? undefined
        : document.body.dataset.contentGeneration;
    if (generation && !headers.has(contentGenerationHeader))
      headers.set(contentGenerationHeader, generation);
  }
  const response = await fetch(path, {
    ...options,
    cache: "no-store",
    headers,
  });
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    if (!response.ok) throw new ApiError(en.common.error, response.status);
    throw new Error(en.common.error);
  }
  if (!response.ok) {
    const message =
      body &&
      typeof body === "object" &&
      "error" in body &&
      typeof body.error === "string"
        ? body.error
        : en.common.error;
    const code =
      body &&
      typeof body === "object" &&
      "code" in body &&
      typeof body.code === "string"
        ? body.code
        : undefined;
    if (code === recentSignInRequiredCode && typeof window !== "undefined")
      window.dispatchEvent(new Event(recentSignInRequiredEvent));
    throw new ApiError(message, response.status, code);
  }
  return body as T;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : en.common.error;
}

export function useResource<T>(path: string | null) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);

  useEffect(() => {
    if (!path) return;
    let active = true;
    request<T>(path)
      .then((value) => {
        if (active) {
          setData(value);
          setError(undefined);
        }
      })
      .catch((cause: unknown) => {
        if (active) setError(errorMessage(cause));
      });
    return () => {
      active = false;
    };
  }, [path, revision]);

  return { data, error, refresh };
}
