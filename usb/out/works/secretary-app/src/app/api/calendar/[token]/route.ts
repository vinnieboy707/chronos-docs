import { anonSupabase } from "@/lib/supabase/server";
import { buildFeedIcs, type FeedData } from "@/lib/feed";

/** Private calendar feed. The token in the address is the only key; unknown tokens get 404. */
export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const clean = token.replace(/\.ics$/, "");
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(clean)) return new Response("Not found", { status: 404 });
  const { data, error } = await anonSupabase().rpc("sec_feed", { p_token: clean });
  if (error) return new Response("Calendar temporarily unavailable", { status: 503 });
  if (!data) return new Response("Not found", { status: 404 });
  const ics = buildFeedIcs(data as FeedData, new Date(), new URL(_req.url).host);
  return new Response(ics, {
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "content-disposition": 'inline; filename="secretary.ics"',
      "cache-control": "private, max-age=900",
      "x-robots-tag": "noindex",
    },
  });
}
