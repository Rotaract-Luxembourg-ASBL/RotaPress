"use client";

import { registerOverlayPortal } from "@puckeditor/core";
import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";

/** A link inside a canvas block. Puck otherwise takes its clicks for selection and drag. */
export function CanvasLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  const link = useRef<HTMLAnchorElement>(null);
  useEffect(
    () => registerOverlayPortal(link.current, { disableDrag: true }),
    [],
  );
  return (
    <Link ref={link} className="text-link" href={href} target="_blank">
      {children}
    </Link>
  );
}
