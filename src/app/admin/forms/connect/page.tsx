import type { Metadata } from "next";
import { ClubWebhook } from "@/features/forms/ui/club-webhook";

export const metadata: Metadata = { title: "Connect another app" };

export default function ConnectAnotherAppPage() {
  return <ClubWebhook />;
}
