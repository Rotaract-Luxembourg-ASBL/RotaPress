import { z } from "zod";

export const webhookEndpointSchema = z
  .url()
  .max(1000)
  .refine((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      (!url.port || url.port === "443") &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      /^[a-z0-9.-]+$/i.test(url.hostname) &&
      url.hostname.includes(".") &&
      !/^\d+(\.\d+){3}$/.test(url.hostname) &&
      !/(^|\.)(localhost|local|internal|test|invalid|example)$/i.test(
        url.hostname,
      )
    );
  }, "Use a public HTTPS hostname on port 443, without credentials, query parameters or fragments.");

/**
 * Where notices go, without the path. Slack, Discord and Zapier addresses carry
 * their token in the path, so anything outside administration sees only this.
 */
export function maskedDestination(endpoint: string): string {
  if (!URL.canParse(endpoint)) return "";
  const url = new URL(endpoint);
  return `${url.origin}${url.pathname === "/" ? "" : "/…"}`;
}

export const webhookSaveSchema = z
  .object({
    expectedRevision: z.int().nonnegative(),
    endpoint: webhookEndpointSchema,
    enabled: z.boolean(),
    /** Also notify when a response's status changes. Omitted keeps the saved choice. */
    statusEvents: z.boolean().optional(),
    secret: z
      .string()
      .min(32)
      .max(128)
      .regex(/^[\x21-\x7e]+$/)
      .optional(),
  })
  .strict();

export type WebhookSettings = {
  configured: boolean;
  endpoint: string;
  enabled: boolean;
  statusEvents: boolean;
  revision: number;
  secretConfigured: boolean;
  deliveryEnabled: boolean;
  /** Stopped trying after repeated failures; saving the settings starts again. */
  paused: boolean;
  deliveries: {
    id: string;
    formId: string;
    submissionId: string;
    /** The response arriving, or its review status changing to `responseStatus`. */
    event: "received" | "status_changed";
    responseStatus: string | null;
    status: string;
    attempts: number;
    errorCode: string | null;
    createdAt: string;
  }[];
};
