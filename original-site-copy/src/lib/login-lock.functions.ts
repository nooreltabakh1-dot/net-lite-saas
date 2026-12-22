import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

type ClearContext = {
  userId: string;
  claims: { email?: string } | null;
};

/**
 * Clears the login failure counter for the account that just signed in.
 *
 * The browser must not call public.clear_login_failures any more: it deleted the
 * caller's own lock row, so a guessing script could reset it after every four
 * failures and the five-failure lock never fired. The database now grants that
 * function to the service role only, and this server function is the one path
 * that uses it. It refuses an email that is not the email of the calling session.
 */
export const clearLoginFailures = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { email: string }) => z.object({
    email: z.string().trim().min(3).max(254),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const ctx = context as ClearContext;
    const sessionEmail = (ctx.claims?.email ?? "").trim().toLowerCase();
    if (!sessionEmail || sessionEmail !== data.email.trim().toLowerCase()) {
      throw new Error("غير مصرح بهذا الإجراء.");
    }
    const { error } = await (supabaseAdmin as any).rpc("clear_login_failures", { p_email: sessionEmail });
    if (error) throw new Error("تعذر تحديث حالة تسجيل الدخول.");
    return { cleared: true };
  });
