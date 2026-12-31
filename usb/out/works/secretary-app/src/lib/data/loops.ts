"use client";
import { supabase } from "@/lib/supabase/client";
import type { LoopTemplate } from "@/lib/loops";
import type { LoopRow } from "./types";

/** Start a loop from a catalogue template. */
export async function startLoop(t: LoopTemplate, startedOn: string): Promise<LoopRow> {
  const { data, error } = await supabase()
    .from("sec_loops")
    .insert({
      template_id: String(t.id),
      name: t.name,
      tier: t.tier,
      schedule: t.schedule,
      start_time: t.time,
      minutes: t.minutes,
      action_type: t.actionType,
      started_on: startedOn,
    })
    .select("*")
    .single();
  if (error) throw new Error("Couldn't start that loop. Try again.");
  return data as LoopRow;
}

/** Record a checkpoint as done, skipped or snoozed. */
export async function setCheckpoint(loopId: string, dueOn: string, status: "done" | "skipped" | "snoozed"): Promise<void> {
  const { error } = await supabase()
    .from("sec_checkpoints")
    .upsert({ loop_id: loopId, due_on: dueOn, status, done_at: new Date().toISOString() }, { onConflict: "loop_id,due_on" });
  if (error) throw new Error("Couldn't save that. Try again.");
}

/** Undo a checkpoint mark. */
export async function clearCheckpoint(loopId: string, dueOn: string): Promise<void> {
  const { error } = await supabase().from("sec_checkpoints").delete().eq("loop_id", loopId).eq("due_on", dueOn);
  if (error) throw new Error("Couldn't undo that. Try again.");
}
