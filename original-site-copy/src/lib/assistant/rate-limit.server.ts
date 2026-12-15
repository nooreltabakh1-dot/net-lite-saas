import type { OwnerContext } from "./auth.server";

/** Atomically count one authenticated assistant message against the user's 10-minute window. */
export async function enforceAssistantRateLimit(context: OwnerContext): Promise<boolean> {
  const { data, error } = await (context.supabase as any).rpc("consume_assistant_chat_rate_limit");
  if (error) {
    console.error("[Assistant rate limit] check failed", error.message);
    throw new Error("تعذر التحقق من حد استخدام المساعد حاليًا.");
  }
  return data === true;
}
