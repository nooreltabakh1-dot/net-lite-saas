import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { MAX_RESTORE_BYTES, RESTORE_CONFIRM_WORD } from "./platform-restore.constants";

export { MAX_RESTORE_BYTES, RESTORE_CONFIRM_WORD };

/**
 * Restoring a backup file over the live platform.
 *
 * The whole restore runs inside one database function (platform_restore_apply),
 * so it either lands completely or not at all: the validation, the safety copy,
 * the clearing, the load and the checks are one transaction. This file only
 * carries the payload across and records attempts that never reached the
 * database (wrong size, wrong word, refused by the checks).
 */

const db = supabaseAdmin as unknown as {
  from: (table: string) => any;
  rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: any; error: any }>;
};


export type RestorePreview = {
  ok: true;
  exported_at: string | null;
  schema_version: string;
  total_rows: number;
  tables: number;
  tenants: number;
  customers: number;
  lines: number;
  invoices: number;
  packages: number;
  family_groups: number;
  accounts: number;
};

export type RestoreResult = {
  ok: true;
  run_id: string;
  snapshot_id: string;
  rows: number;
  tables: Record<string, number>;
  tenants: Array<{ name: string; customers: number; lines: number; invoices: number }>;
  cleared_tables: string[];
  placeholder_logins: number;
  exported_at: string | null;
};

export type RestoreAttempt = {
  id: string;
  started_at: string;
  finished_at: string | null;
  status: string;
  source_exported_at: string | null;
  source_rows: number | null;
  restored_rows: number | null;
  size_bytes: number | null;
  error: string | null;
};

export type RestoreSnapshot = {
  id: string;
  created_at: string;
  size_bytes: number;
  total_rows: number;
};

export function payloadBytes(payload: unknown): number {
  return new TextEncoder().encode(JSON.stringify(payload) ?? "").byteLength;
}

/** Reads the file and reports what is inside it. Writes nothing. */
export async function validatePlatformRestore(payload: unknown): Promise<RestorePreview> {
  const { data, error } = await db.rpc("platform_restore_validate", { p_payload: payload });
  if (error) throw new Error("الملف مش صالح: " + error.message);
  if (!data || data.ok !== true) throw new Error("الملف مش صالح");
  return data as RestorePreview;
}

/** Runs the restore. Every check that fails inside the transaction rolls it all back. */
export async function applyPlatformRestore(
  payload: unknown,
  confirm: string,
  actor: string,
): Promise<RestoreResult> {
  const { data, error } = await db.rpc("platform_restore_apply", {
    p_payload: payload,
    p_confirm: confirm,
    p_actor: actor,
  });
  if (error) throw new Error(error.message);
  if (!data || data.ok !== true) throw new Error("الرفع ما تمّش");
  return data as RestoreResult;
}

/** Keeps a line for every attempt, including the ones the database refused. */
export async function recordRestoreAttempt(input: {
  actor: string | null;
  status: "failed" | "rejected";
  sizeBytes: number | null;
  sourceRows?: number | null;
  exportedAt?: string | null;
  error: string;
}) {
  try {
    await db.from("platform_restore_runs").insert({
      status: input.status,
      actor: input.actor,
      finished_at: new Date().toISOString(),
      source_rows: input.sourceRows ?? null,
      source_exported_at: input.exportedAt ?? null,
      size_bytes: input.sizeBytes ?? null,
      error: input.error.slice(0, 1000),
    });
  } catch (error) {
    console.error("[restore] could not record the attempt", String(error));
  }
}

export async function listRestoreHistory(): Promise<{
  attempts: RestoreAttempt[];
  snapshots: RestoreSnapshot[];
}> {
  const runs = await db.from("platform_restore_runs")
    .select("id,started_at,finished_at,status,source_exported_at,source_rows,restored_rows,size_bytes,error")
    .order("started_at", { ascending: false })
    .limit(8);
  if (runs.error) throw new Error("تعذر قراءة سجل الرفع: " + runs.error.message);

  const snapshots = await db.from("platform_restore_snapshots")
    .select("id,created_at,size_bytes,total_rows")
    .order("created_at", { ascending: false })
    .limit(3);
  if (snapshots.error) throw new Error("تعذر قراءة النسخ المحفوظة: " + snapshots.error.message);

  return {
    attempts: (runs.data ?? []) as RestoreAttempt[],
    snapshots: (snapshots.data ?? []) as RestoreSnapshot[],
  };
}
