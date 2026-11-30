import { pingDatabase } from "@/infrastructure/database/client";
import { json } from "@/core/http";

export const runtime = "nodejs";
export async function GET() {
  try {
    await pingDatabase();
    return json({ status: "ok", application: "RotaPress" });
  } catch { return json({ status: "unavailable" }, 503); }
}
