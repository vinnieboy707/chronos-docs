import type { Schedule } from "@/lib/loops";
import type { Sealed, KeyringRecord } from "@/lib/crypto/envelope";
import type { EntryKind } from "@/lib/money";
import type { SubmissionKind, SubmissionStatus } from "@/lib/submissions";

/** Row shapes as stored in Supabase (snake_case). */
export interface ProfileRow {
  user_id: string;
  display_name: string | null;
  timezone: string;
  intro_seen_at: string | null;
  onboarded_at: string | null;
  onboarding_step: string | null;
  prefs: Record<string, unknown>;
}

export type KeyringRow = KeyringRecord & { user_id: string };

export interface VaultRow {
  user_id: string;
  enc: Sealed;
  version: number;
  updated_at: string;
}

export interface LoopRow {
  id: string;
  user_id: string;
  template_id: string | null;
  name: string;
  tier: number;
  schedule: Schedule;
  start_time: string;
  minutes: number;
  action_type: string;
  contact_email: string | null;
  alert_days: number[];
  status: "active" | "paused" | "ended";
  started_on: string;
  created_at: string;
}

export interface CheckpointRow {
  id: string;
  loop_id: string;
  due_on: string;
  status: "done" | "skipped" | "snoozed";
  snoozed_to: string | null;
  done_at: string;
}

export interface CycleRow {
  id: string;
  provider_name: string;
  parent_network: string | null;
  tier: number;
  start_on: string;
  hard_expire_on: string;
  overlap_days: number;
  cooldown_days: number;
  zero_lapse: boolean;
  status: "planned" | "active" | "completed" | "expired";
  notes_enc: Sealed | null;
}

export interface LedgerRow {
  id: string;
  occurred_on: string;
  kind: EntryKind;
  category: string;
  loop_id: string | null;
  submission_id: string | null;
  enc: Sealed;
  created_at: string;
}

/** Decrypted part of a ledger row. */
export interface LedgerSecret {
  amountCents: number;
  counterparty?: string;
  memo?: string;
}

export interface SubmissionRow {
  id: string;
  kind: SubmissionKind;
  title: string;
  organization: string | null;
  status: SubmissionStatus;
  due_on: string | null;
  submitted_on: string | null;
  decision_on: string | null;
  portal_url: string | null;
  enc: Sealed | null;
  created_at: string;
  updated_at: string;
}

/** Decrypted part of a submission. */
export interface SubmissionSecret {
  amountRequestedCents?: number;
  reference?: string;
  notes?: string;
}

export interface SubmissionEventRow {
  id: number;
  submission_id: string;
  from_status: string | null;
  to_status: string;
  at: string;
}

export interface DocumentRow {
  id: string;
  storage_path: string;
  doc_type: string;
  size_bytes: number;
  submission_id: string | null;
  enc: Sealed;
  created_at: string;
}

/** Decrypted part of a document row. */
export interface DocumentSecret {
  name: string;
  mime: string;
  notes?: string;
}

export interface ActionStatusRow {
  action_key: string;
  done_at: string | null;
  dismissed: boolean;
}

export interface AuditRow {
  id: number;
  at: string;
  action: "insert" | "update" | "delete";
  entity: string;
  entity_id: string | null;
}
