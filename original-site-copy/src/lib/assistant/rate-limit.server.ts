import { supabaseAdmin } from '@/integrations/supabase/client.server';

type RateLimitRpcClient = {
  rpc: (
    functionName: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { code?: string } | null }>;
};

export async function consumeAssistantChatRateLimit(userId: string): Promise<boolean> {
  // The SQL function is introduced by the adjacent migration; keep this narrow
  // cast until Supabase's generated Database types are refreshed from that schema.
  const admin = supabaseAdmin as unknown as RateLimitRpcClient;
  const { data, error } = await admin.rpc('consume_assistant_chat_rate_limit', {
    p_user_id: userId,
  });

  if (error) {
    console.error('[Assistant rate limit] check failed', { code: error.code });
    throw new Error('تعذر التحقق من حد استخدام المساعد حاليًا.');
  }

  return data === true;
}
