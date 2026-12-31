import { serverSupabase } from "@/lib/supabase/server";
import { pushConfigured, sendAll, type PushTarget } from "@/lib/push/server";

/** Sends one test reminder to the signed-in user's own devices. */
export async function POST() {
  if (!pushConfigured()) return Response.json({ error: "Reminders aren't switched on for this app yet." }, { status: 503 });
  const sb = await serverSupabase();
  const { data: auth } = await sb.auth.getUser();
  if (!auth.user) return Response.json({ error: "Sign in first." }, { status: 401 });
  const { data, error } = await sb.from("sec_push_subscriptions").select("endpoint,p256dh,auth:auth_key");
  if (error) return Response.json({ error: "Couldn't read your devices." }, { status: 502 });
  if (!data?.length) return Response.json({ error: "No device is set up yet. Tap Turn on reminders first." }, { status: 400 });
  const res = await sendAll(data as PushTarget[], { title: "Secretary", body: "Test reminder: this is how your morning nudge will look.", url: "/today" });
  if (res.gone.length) await sb.from("sec_push_subscriptions").delete().in("endpoint", res.gone);
  return Response.json({ sent: res.sent });
}
