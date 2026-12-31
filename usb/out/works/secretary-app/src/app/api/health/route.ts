import { supabaseConfigured } from "@/lib/supabase/env";
import { pushConfigured } from "@/lib/push/server";

/** Which parts of the app are configured. Reveals no values. */
export function GET() {
  return Response.json({
    ok: true,
    database: supabaseConfigured(),
    reminders: pushConfigured(),
    cron: Boolean(process.env.CRON_SECRET),
    version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "local",
  });
}
