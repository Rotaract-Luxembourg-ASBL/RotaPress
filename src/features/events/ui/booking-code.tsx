"use client";

import Image from "next/image";
import { useState } from "react";
import { Dialog, DialogActions } from "@/ui/dialog";
import { Icon } from "@/ui/icon";
import { Notice } from "@/ui/primitives";

/**
 * A confirmed booking's QR code for the door. The image comes from the server
 * and holds only an opaque scan address; it opens nothing without staff access.
 */
export function BookingCodeButton({
  registrationId,
  eventTitle,
}: {
  registrationId: string;
  eventTitle: string;
}) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <>
      <button
        type="button"
        className="button button-outline button-small booking-code-button"
        aria-label={`Show QR code: ${eventTitle}`}
        onClick={() => {
          setFailed(false);
          setOpen(true);
        }}
      >
        <Icon name="qr" />
        QR code
      </button>
      {open && (
        <Dialog
          title={eventTitle}
          size="small"
          onClose={() => setOpen(false)}
          actions={
            <DialogActions>
              <button
                type="button"
                className="button button-accent"
                onClick={() => setOpen(false)}
              >
                Done
              </button>
            </DialogActions>
          }
        >
          <div className="booking-code">
            {failed ? (
              <Notice>The code could not be loaded. Close and try again.</Notice>
            ) : (
              <Image
                unoptimized
                src={`/api/registrations/${encodeURIComponent(registrationId)}/pass`}
                alt={`QR code for ${eventTitle}`}
                width={264}
                height={264}
                onError={() => setFailed(true)}
              />
            )}
            <p>Show this at the door.</p>
          </div>
        </Dialog>
      )}
    </>
  );
}
