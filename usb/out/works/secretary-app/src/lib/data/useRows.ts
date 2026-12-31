"use client";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";

/** Load rows from one table (row level security limits them to the signed-in user). */
export function useRows<T>(table: string, select = "*", order?: { column: string; ascending?: boolean }) {
  const [rows, setRows] = useState<T[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    let q = supabase().from(table).select(select);
    if (order) q = q.order(order.column, { ascending: order.ascending ?? true });
    const { data, error: err } = await q;
    if (err) setError("Couldn't load this list. Check your connection and try again.");
    else {
      setError(null);
      setRows((data ?? []) as T[]);
    }
    setLoading(false);
  }, [table, select, order?.column, order?.ascending]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let alive = true;
    void (async () => {
      let q = supabase().from(table).select(select);
      if (order) q = q.order(order.column, { ascending: order.ascending ?? true });
      const { data, error: err } = await q;
      if (!alive) return;
      if (err) setError("Couldn't load this list. Check your connection and try again.");
      else {
        setError(null);
        setRows((data ?? []) as T[]);
      }
      setLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, [table, select, order?.column, order?.ascending]); // eslint-disable-line react-hooks/exhaustive-deps
  return { rows, loading, error, reload, setRows };
}
