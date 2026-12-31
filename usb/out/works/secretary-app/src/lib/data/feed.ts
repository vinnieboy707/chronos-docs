"use client";
import { supabase } from "@/lib/supabase/client";
import { randomToken, sha256Hex, type Sealed } from "@/lib/crypto/envelope";

/** The private calendar feed address for a token. */
export function feedUrl(token: string): string {
  return `${window.location.origin}/api/calendar/${token}`;
}

/** Same address with the webcal scheme, which phones open straight into their calendar app. */
export function webcalUrl(token: string): string {
  return feedUrl(token).replace(/^https?:/, "webcal:");
}

/**
 * Make (or replace) the private calendar link. The server stores only a hash of the token;
 * the token itself is kept encrypted in the profile so the owner can copy it again later.
 */
export async function createFeed(
  userId: string,
  seal: (aad: string, v: unknown) => Promise<Sealed>,
  prefs: Record<string, unknown>,
): Promise<{ token: string; prefs: Record<string, unknown> }> {
  const token = randomToken(32);
  const hash = await sha256Hex(token);
  const { error } = await supabase().from("sec_calendar_feeds").upsert({ user_id: userId, token_hash: hash });
  if (error) throw new Error("Couldn't create the calendar link. Try again.");
  const nextPrefs = { ...prefs, feed_enc: await seal(`feed:${userId}`, token) };
  const { error: e2 } = await supabase().from("sec_profile").update({ prefs: nextPrefs }).eq("user_id", userId);
  if (e2) throw new Error("The link was made but couldn't be saved for later. Copy it now.");
  return { token, prefs: nextPrefs };
}

/** Read the saved feed token back (needs the vault unlocked). */
export async function readFeedToken(
  userId: string,
  prefs: Record<string, unknown> | undefined,
  open: <T>(aad: string, s: Sealed) => Promise<T>,
): Promise<string | null> {
  const sealed = prefs?.feed_enc as Sealed | undefined;
  if (!sealed) return null;
  try {
    return await open<string>(`feed:${userId}`, sealed);
  } catch {
    return null;
  }
}
