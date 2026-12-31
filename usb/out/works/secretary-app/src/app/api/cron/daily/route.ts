import { anonSupabase } from "@/lib/supabase/server";
import { remindersFor, reminderText, type AgendaInput } from "@/lib/agenda";
import { todayInZone } from "@/lib/loops";
import { pushConfigured, sendAll, type PushTarget } from "@/lib/push/server";

interface Target extends AgendaInput {
  user_id: string;
  timezone: string | null;
  subscriptions: PushTarget[];
}

/** Morning reminder run (Vercel Cron). Sends counts only, never names or amounts. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return new Response("Unauthorized", { status: 401 });
  if (!pushConfigured()) return Response.json({ ok: false, reason: "push keys not configured" }, { status: 503 });
  const sb = anonSupabase();
  const { data, error } = await sb.rpc("sec_push_targets", { p_secret: secret });
  if (error) return Response.json({ ok: false, reason: "database refused" }, { status: 502 });
  let users = 0;
  let sent = 0;
  let removed = 0;
  for (const t of (data ?? []) as Target[]) {
    const today = todayInZone(t.timezone ?? undefined);
    const text = reminderText(remindersFor(t, today));
    if (!text) continue;
    users++;
    const res = await sendAll(t.subscriptions, { ...text, url: "/today" });
    sent += res.sent;
    for (const endpoint of res.gone) {
      const { error: dropErr } = await sb.rpc("sec_push_drop", { p_secret: secret, p_endpoint: endpoint });
      if (!dropErr) removed++;
    }
  }
  return Response.json({ ok: true, users, sent, removed });
}
