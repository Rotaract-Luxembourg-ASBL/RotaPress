"use client";

import Link from "next/link";
import { createContext, useContext, useEffect, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useResource, type CurrentUser } from "./api";
import { isMemberPortalHref } from "./member-portal-links";

const AccountContext = createContext({
  signedIn: false,
  staff: false,
  memberPortal: true,
});

/** Session-aware chrome stays private and does not change cached page content. */
export function PublicAccountProvider({
  children,
  preview = false,
  memberPortal = true,
}: {
  children: ReactNode;
  preview?: boolean;
  /** From the published site on the server, so links never flash before hiding. */
  memberPortal?: boolean;
}) {
  const pathname = usePathname();
  const { data, refresh } = useResource<CurrentUser>(
    preview ? null : `/api/me?view=${encodeURIComponent(pathname)}`,
  );
  useEffect(() => {
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);
  return (
    <AccountContext.Provider
      value={{
        signedIn: Boolean(data?.actor),
        staff: Boolean(data?.actor && data.capabilities.length),
        memberPortal: data ? data.features.member_portal : memberPortal,
      }}
    >
      {children}
    </AccountContext.Provider>
  );
}

/** Whether the club's member portal is on, as far as the public chrome knows. */
export function useMemberPortal() {
  return useContext(AccountContext).memberPortal;
}

/**
 * A sign-in or portal link from the header, footer or page content. It reads
 * "My account" once signed in and is left out while the member portal is off;
 * staff then sign in from /admin.
 */
export function PublicAccountLink({
  href = "/sign-in?next=/membership",
  className,
  children = "Member login",
}: {
  href?: string;
  className?: string;
  children?: ReactNode;
}) {
  const { signedIn, memberPortal } = useContext(AccountContext);
  if (!memberPortal && isMemberPortalHref(href)) return null;
  const signIn =
    memberPortal && (href === "/sign-in" || href.startsWith("/sign-in?"));
  return (
    <Link
      className={className}
      href={signIn && signedIn ? "/membership" : href}
    >
      {signIn && signedIn ? "My account" : children}
    </Link>
  );
}

export function PublicAdministrationLink() {
  const { staff } = useContext(AccountContext);
  return staff ? <Link href="/admin">Administration</Link> : null;
}
