import "server-only";
import { sendNotification, setVapidDetails } from "web-push";

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** True when the VAPID keys are configured on the server. */
export function pushConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}

let configured = false;
function setup(): void {
  if (configured) return;
  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) throw new Error("Push keys are not configured.");
  setVapidDetails(process.env.VAPID_SUBJECT || "mailto:reminders@secretary.invalid", pub, priv);
  configured = true;
}

/**
 * Send one notification to each target. Returns which endpoints are gone (404/410)
 * so the caller can remove them. The payload must never contain private values.
 */
export async function sendAll(targets: readonly PushTarget[], payload: { title: string; body: string; url?: string }): Promise<{ sent: number; gone: string[]; failed: number }> {
  setup();
  const body = JSON.stringify(payload);
  let sent = 0;
  let failed = 0;
  const gone: string[] = [];
  await Promise.all(
    targets.map(async (t) => {
      try {
        await sendNotification({ endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } }, body, { TTL: 6 * 3600, urgency: "normal" });
        sent++;
      } catch (err) {
        const code = (err as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) gone.push(t.endpoint);
        else failed++;
      }
    }),
  );
  return { sent, gone, failed };
}
