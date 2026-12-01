"use client";
import type { GoogleAuthSettings } from "@/core/auth/google_auth_schemas";
import type { AutomationAvailabilityState } from "@/integrations/automation/availability_schemas";
import type { EmailWorkspace } from "@/integrations/email/email_schemas";
import type { LumaAvailabilityDto } from "@/integrations/luma/luma_schemas";
import { useCurrentUser } from "@/ui/admin-shell";
import { useResource } from "@/ui/api";
import type { AppSignals } from "./app-registry";

/** Reads each app's state; the server decides who may see it. */
export function useAppSignals(): AppSignals & {
  allowed: boolean;
  /** Every state has loaded (never true without permission). */
  loaded: boolean;
} {
  const me = useCurrentUser();
  const allowed = me.capabilities.includes("integrations.manage");
  const email = useResource<EmailWorkspace>(
    allowed ? "/api/admin/integrations/email" : null,
  );
  const google = useResource<GoogleAuthSettings>(
    allowed ? "/api/admin/integrations/google" : null,
  );
  const luma = useResource<LumaAvailabilityDto>(
    allowed ? "/api/admin/integrations/luma" : null,
  );
  const automation = useResource<{ items: AutomationAvailabilityState[] }>(
    allowed ? "/api/admin/integrations/automation/availability" : null,
  );
  return {
    allowed,
    loaded: Boolean(email.data && google.data && luma.data && automation.data),
    features: me.features,
    email: email.data,
    google: google.data,
    luma: luma.data,
    automation: automation.data?.items,
  };
}
