import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { services } from "@/composition/services";
import { config } from "@/core/config";
import { pingDatabase } from "@/infrastructure/database/client";
import {
  ScheduledRunLog,
  scheduledTaskStatus,
} from "@/infrastructure/hosting/scheduled_runs";

export const metadata: Metadata = {
  title: "Installation status",
  robots: { index: false, follow: false },
};

type Row = {
  title: string;
  status: "pass" | "attention";
  summary: string;
  action?: string;
};

/**
 * After a shared-hosting installation, /install (and any old installer address)
 * shows whether the website, its database and the scheduled task work. It names
 * no accounts, paths or versions, and holds no links or keys: those stay in the
 * private data folder. Docker installations have no installer, so no page.
 */
export default async function InstallationStatusPage() {
  await connection();
  if (!config.ROTAPRESS_CRON_KEY_SHA256 || !config.ROTAPRESS_DATA_DIR) notFound();
  const database = await pingDatabase().then(
    () => true,
    () => false,
  );
  const club = database
    ? await services.organization.publicIdentity().catch(() => null)
    : null;
  const task = scheduledTaskStatus(
    await new ScheduledRunLog(config.ROTAPRESS_DATA_DIR).read(),
    new Date(),
  );
  const rows: Row[] = [
    {
      title: "Installation",
      status: "pass",
      summary: "RotaPress is installed and the website is running.",
    },
    database
      ? {
          title: "Database health",
          status: "pass",
          summary:
            "Connected with the website's restricted account. The tables match this release.",
        }
      : {
          title: "Database health",
          status: "attention",
          summary: "The website cannot reach its database right now.",
          action:
            "Wait a minute and reload. If it continues, check MySQL Databases in cPanel and restart the application in Setup Node.js App.",
        },
    club
      ? {
          title: "Club setup",
          status: "pass",
          summary: "The owner has set up the club.",
        }
      : {
          title: "Club setup",
          status: "attention",
          summary: "Waiting for the owner to finish setup.",
          action:
            "Open the private setup link that the installer emailed to the owner, within one hour of installing. If it did not arrive, the installer's last page showed it, and it is saved in rotapress-data/setup-link.txt (File Manager).",
        },
    { title: "Scheduled task", ...task },
  ];
  const ready = rows.every((row) => row.status === "pass");
  return (
    <main id="main-content" className="install-status">
      <h1>Installation status</h1>
      <p className="install-status-lead" role="status">
        {ready
          ? "Everything is working."
          : "RotaPress is installed. Finish the items marked Needs attention."}
      </p>
      <ul className="install-status-list">
        {rows.map((row) => (
          <li key={row.title} data-check={row.title} data-status={row.status}>
            <div className="install-status-head">
              <strong>{row.title}</strong>
              <span className={`install-status-badge is-${row.status}`}>
                <span aria-hidden="true">{row.status === "pass" ? "✓" : "!"}</span>{" "}
                {row.status === "pass" ? "Passed" : "Needs attention"}
              </span>
            </div>
            <p>{row.summary}</p>
            {row.action && (
              <p>
                <strong>What to do:</strong> {row.action}
              </p>
            )}
          </li>
        ))}
      </ul>
      <p className="install-status-links">
        <Link href="/">Open the website</Link>
        {club ? <Link href="/sign-in">Sign in</Link> : null}
      </p>
    </main>
  );
}
