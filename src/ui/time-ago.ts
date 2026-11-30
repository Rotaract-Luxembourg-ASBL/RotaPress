/** "3 minutes ago" for status lines in Settings (updates, backups, scheduled tasks). */
export function ago(iso: string, now: number) {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (minutes < 1) return "less than a minute ago";
  if (minutes < 120) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48
    ? `${hours} hours ago`
    : `${Math.round(hours / 24)} days ago`;
}
