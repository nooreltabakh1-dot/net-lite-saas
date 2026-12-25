import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { MAX_RESTORE_BYTES, RESTORE_CONFIRM_WORD } from "./platform-restore.constants";
import {
  applyPlatformRestore,
  listRestoreHistory,
  payloadBytes,
  recordRestoreAttempt,
  validatePlatformRestore,
  type RestorePreview,
  type RestoreResult,
} from "./platform-restore.server";

type Ctx = {
  userId: string;
  supabase: { rpc: (name: string) => Promise<{ data: unknown; error: { message: string } | null }> };
};

async function assertOwner(context: Ctx) {
  const owner = await context.supabase.rpc("is_owner");
  if (owner.error) throw new Error(owner.error.message);
  if (owner.data !== true) throw new Error("غير مصرح");
}

function guardSize(payload: unknown) {
  const bytes = payloadBytes(payload);
  if (bytes > MAX_RESTORE_BYTES) {
    throw new Error(
      "حجم الملف " + (Math.round(bytes / 1024 / 102.4) / 10) + " ميجا، والحد الأقصى " +
      (MAX_RESTORE_BYTES / 1024 / 1024) + " ميجا.",
    );
  }
  return bytes;
}

/** Reads the uploaded file and returns what it contains. Changes nothing. */
export const previewPlatformRestore = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { payload: unknown }) => input)
  .handler(async ({ data, context }): Promise<{ preview: RestorePreview; bytes: number }> => {
    await assertOwner(context as never);
    const bytes = guardSize(data.payload);
    const preview = await validatePlatformRestore(data.payload);
    return { preview, bytes };
  });

/** Applies the file. One transaction: everything or nothing. */
export const runPlatformRestore = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { payload: unknown; confirm: string }) => input)
  .handler(async ({ data, context }): Promise<RestoreResult> => {
    const ctx = context as unknown as Ctx;
    await assertOwner(ctx);

    if (data.confirm.trim() !== RESTORE_CONFIRM_WORD) {
      throw new Error("اكتب كلمة «" + RESTORE_CONFIRM_WORD + "» للتأكيد");
    }

    const bytes = guardSize(data.payload);
    try {
      return await applyPlatformRestore(data.payload, data.confirm.trim(), ctx.userId);
    } catch (error) {
      const message = String((error as Error)?.message ?? error);
      await recordRestoreAttempt({
        actor: ctx.userId,
        status: "failed",
        sizeBytes: bytes,
        error: message,
      });
      throw new Error(message.replace(/^ERROR:\s*/i, ""));
    }
  });

/** Last attempts and the safety copies that are still held. */
export const platformRestoreHistory = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertOwner(context as never);
    return listRestoreHistory();
  });
