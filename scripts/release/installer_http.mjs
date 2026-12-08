import { createHmac, timingSafeEqual } from "node:crypto";
import { contentSecurityPolicy } from "./installer_pages.mjs";

/*
 * HTTP helpers of the installer: bounded form parsing, response headers, the
 * same-origin rule and sessions signed with the per-installation secret (so every
 * application process accepts the same session).
 */

export const sessionSeconds = 30 * 60;

export const pageHeaders = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Content-Security-Policy": contentSecurityPolicy,
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  // same-origin, not no-referrer: with no-referrer, browsers send `Origin: null` on
  // form posts, which the same-origin check must otherwise refuse.
  "Referrer-Policy": "same-origin",
};

export async function readForm(request, limit) {
  if (!/^application\/x-www-form-urlencoded\b/u.test(request.headers["content-type"] ?? ""))
    throw Object.assign(new Error("form"), { status: 415 });
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error("form"), { status: 413 });
    chunks.push(chunk);
  }
  return Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString("utf8")));
}

/** A small JSON body from the installer's own script; status 415, 413 or 400 otherwise. */
export async function readJson(request, limit) {
  if (!/^application\/json\b/u.test(request.headers["content-type"] ?? ""))
    throw Object.assign(new Error("json"), { status: 415 });
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error("json"), { status: 413 });
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Object.assign(new Error("json"), { status: 400 });
  }
}

export function sameOrigin(request) {
  const origin = request.headers.origin;
  if (!origin) return request.headers["sec-fetch-site"] !== "cross-site";
  // A privacy-restricted origin counts only when the browser states same-origin.
  if (origin === "null") return request.headers["sec-fetch-site"] === "same-origin";
  try {
    return new URL(origin).host === request.headers.host;
  } catch {
    return false;
  }
}

const loopback = (host) => /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])(:\d+)?$/u.test(String(host ?? ""));
/**
 * Whether a form came from a page opened over plain HTTP on a real domain. The
 * session cookie is Secure, so such a browser would never keep it.
 */
export const insecureForm = (request) =>
  /^http:\/\//u.test(request.headers.origin ?? "") && !loopback(request.headers.host);

export function sessions(signing) {
  const sign = (value) => createHmac("sha256", signing).update(value).digest("base64url");
  const same = (left, right) => {
    const a = Buffer.from(String(left));
    const b = Buffer.from(String(right));
    return a.length === b.length && timingSafeEqual(a, b);
  };
  return {
    sign,
    same,
    /** The installer session of a request, or null. */
    read(request) {
      const cookie = /(?:^|;\s*)rotapress_install=([A-Za-z0-9_.-]{1,200})/u.exec(request.headers.cookie ?? "")?.[1];
      const [expires, nonce, signature] = cookie?.split(".") ?? [];
      if (!signature || !same(signature, sign(`${expires}.${nonce}`))) return null;
      return Number(expires) > Date.now() / 1000 ? { nonce } : null;
    },
    cookie(nonce) {
      const expires = Math.floor(Date.now() / 1000) + sessionSeconds;
      return `rotapress_install=${expires}.${nonce}.${sign(`${expires}.${nonce}`)}; Path=/install; Max-Age=${sessionSeconds}; HttpOnly; Secure; SameSite=Strict`;
    },
    csrf: (current) => sign(`csrf:${current.nonce}`),
  };
}
