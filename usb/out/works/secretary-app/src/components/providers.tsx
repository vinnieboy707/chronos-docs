"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase/client";
import {
  CryptoError,
  changePassphrase,
  createKeyring,
  openJson,
  sealJson,
  unlockKeyring,
  type KeyringRecord,
  type Sealed,
} from "@/lib/crypto/envelope";
import { forgetKey, recallKey, rememberKey } from "@/lib/crypto/devicekey";
import type { ProfileRow } from "@/lib/data/types";

// ---------------------------------------------------------------- toasts
type Toast = { id: number; text: string; tone: "ok" | "bad" | "info" };
const ToastCtx = createContext<(text: string, tone?: Toast["tone"]) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

function ToastHost({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, tone: Toast["tone"] = "info") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex flex-col items-center gap-2 px-4 lg:bottom-6">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto max-w-md rounded-xl px-4 py-3 text-sm font-medium shadow-lg ${
              t.tone === "ok" ? "bg-ok text-white" : t.tone === "bad" ? "bg-bad text-white" : "bg-ink text-paper"
            }`}
          >
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

// ---------------------------------------------------------------- session + profile
interface SessionState {
  user: User | null;
  loading: boolean;
  profile: ProfileRow | null;
  refreshProfile: () => Promise<void>;
  updateProfile: (patch: Partial<ProfileRow>) => Promise<void>;
  signOut: () => Promise<void>;
}
const SessionCtx = createContext<SessionState | null>(null);
export function useSession(): SessionState {
  const s = useContext(SessionCtx);
  if (!s) throw new Error("useSession outside provider");
  return s;
}

// ---------------------------------------------------------------- vault key
export type VaultStatus = "loading" | "none" | "locked" | "unlocked";
interface VaultState {
  status: VaultStatus;
  key: CryptoKey | null;
  create: (passphrase: string, remember: boolean) => Promise<void>;
  unlock: (passphrase: string, remember: boolean) => Promise<void>;
  lock: () => Promise<void>;
  changePass: (oldPass: string, newPass: string) => Promise<void>;
  seal: (aad: string, value: unknown) => Promise<Sealed>;
  open: <T>(aad: string, sealed: Sealed) => Promise<T>;
}
const VaultCtx = createContext<VaultState | null>(null);
export function useVault(): VaultState {
  const v = useContext(VaultCtx);
  if (!v) throw new Error("useVault outside provider");
  return v;
}

const IDLE_LOCK_MS = 20 * 60 * 1000;

function VaultHost({ user, children }: { user: User | null; children: ReactNode }) {
  const [status, setStatus] = useState<VaultStatus>("loading");
  const [key, setKey] = useState<CryptoKey | null>(null);
  const record = useRef<KeyringRecord | null>(null);
  const remembered = useRef(false);

  const load = useCallback(async () => {
    if (!user) return;
    const { data, error } = await supabase().from("sec_keyring").select("kdf,salt,wrapped_key,check_value").maybeSingle();
    if (error) {
      setStatus("locked");
      return;
    }
    if (!data) {
      record.current = null;
      setStatus("none");
      return;
    }
    record.current = data as KeyringRecord;
    const k = await recallKey(user.id);
    if (k) {
      remembered.current = true;
      setKey(k);
      setStatus("unlocked");
    } else setStatus("locked");
  }, [user]);

  useEffect(() => {
    let alive = true;
    void Promise.resolve().then(() => {
      if (alive) void load();
    });
    return () => {
      alive = false;
    };
  }, [load]);

  // Lock after a stretch of no activity, unless the key is remembered on this device.
  useEffect(() => {
    if (status !== "unlocked" || remembered.current) return;
    let timer = setTimeout(() => {
      setKey(null);
      setStatus("locked");
    }, IDLE_LOCK_MS);
    const bump = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        setKey(null);
        setStatus("locked");
      }, IDLE_LOCK_MS);
    };
    const events = ["pointerdown", "keydown", "visibilitychange"] as const;
    for (const e of events) window.addEventListener(e, bump);
    return () => {
      clearTimeout(timer);
      for (const e of events) window.removeEventListener(e, bump);
    };
  }, [status]);

  const create = useCallback(
    async (passphrase: string, remember: boolean) => {
      if (!user) throw new Error("Sign in first.");
      const { record: rec, key: k } = await createKeyring(passphrase);
      const { error } = await supabase().from("sec_keyring").insert({ user_id: user.id, ...rec });
      if (error) throw new Error("Couldn't save your vault. Check your connection and try again.");
      record.current = rec;
      if (remember) await rememberKey(user.id, k);
      remembered.current = remember;
      setKey(k);
      setStatus("unlocked");
    },
    [user],
  );

  const unlock = useCallback(
    async (passphrase: string, remember: boolean) => {
      if (!user || !record.current) throw new Error("Nothing to unlock yet.");
      const k = await unlockKeyring(record.current, passphrase);
      if (remember) await rememberKey(user.id, k);
      remembered.current = remember;
      setKey(k);
      setStatus("unlocked");
    },
    [user],
  );

  const lock = useCallback(async () => {
    if (user) await forgetKey(user.id);
    remembered.current = false;
    setKey(null);
    setStatus(record.current ? "locked" : "none");
  }, [user]);

  const changePass = useCallback(
    async (oldPass: string, newPass: string) => {
      if (!user || !record.current) throw new Error("Nothing to change yet.");
      const next = await changePassphrase(record.current, oldPass, newPass);
      const { error } = await supabase().from("sec_keyring").update(next).eq("user_id", user.id);
      if (error) throw new Error("Couldn't save the new passphrase. Your old one still works.");
      record.current = next;
    },
    [user],
  );

  const seal = useCallback(
    async (aad: string, value: unknown) => {
      if (!key) throw new CryptoError("Unlock your vault first.");
      return sealJson(key, aad, value);
    },
    [key],
  );
  const open = useCallback(
    async <T,>(aad: string, sealed: Sealed) => {
      if (!key) throw new CryptoError("Unlock your vault first.");
      return openJson<T>(key, aad, sealed);
    },
    [key],
  );

  const effectiveStatus: VaultStatus = user ? status : "loading";
  const effectiveKey = user ? key : null;
  const value = useMemo(
    () => ({ status: effectiveStatus, key: effectiveKey, create, unlock, lock, changePass, seal, open }),
    [effectiveStatus, effectiveKey, create, unlock, lock, changePass, seal, open],
  );
  return <VaultCtx.Provider value={value}>{children}</VaultCtx.Provider>;
}

/** All app-wide state: toasts, session, profile and the vault key. */
export function Providers({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<ProfileRow | null>(null);

  useEffect(() => {
    const sb = supabase();
    void sb.auth.getUser().then(({ data }) => {
      setUser(data.user ?? null);
      setLoading(false);
    });
    const { data: sub } = sb.auth.onAuthStateChange((_e, session) => setUser(session?.user ?? null));
    return () => sub.subscription.unsubscribe();
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!user) return;
    const { data } = await supabase().from("sec_profile").select("*").maybeSingle();
    setProfile((data as ProfileRow | null) ?? null);
  }, [user]);

  useEffect(() => {
    if (!user) return;
    let alive = true;
    void supabase()
      .from("sec_profile")
      .select("*")
      .maybeSingle()
      .then(({ data }) => {
        if (alive) setProfile((data as ProfileRow | null) ?? null);
      });
    return () => {
      alive = false;
    };
  }, [user]);

  const updateProfile = useCallback(
    async (patch: Partial<ProfileRow>) => {
      if (!user) return;
      const { data, error } = await supabase().from("sec_profile").update(patch).eq("user_id", user.id).select("*").single();
      if (!error) setProfile(data as ProfileRow);
    },
    [user],
  );

  const signOut = useCallback(async () => {
    await supabase().auth.signOut();
    setProfile(null);
    window.location.replace(`${window.location.origin}/login`);
  }, []);

  const session = useMemo(
    () => ({ user, loading, profile: user ? profile : null, refreshProfile, updateProfile, signOut }),
    [user, loading, profile, refreshProfile, updateProfile, signOut],
  );

  return (
    <ToastHost>
      <SessionCtx.Provider value={session}>
        <VaultHost user={user}>{children}</VaultHost>
      </SessionCtx.Provider>
    </ToastHost>
  );
}
