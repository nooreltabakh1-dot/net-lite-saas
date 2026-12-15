import { supabaseAdmin } from '@/integrations/supabase/client.server';

export async function consumeAssistantChatRateLimit(userId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin.rpc('consume_assistant_chat_rate_limit', {
    p_user_id: userId,
  });

  if (error) {
    console.error('[Assistant rate limit] check failed', { code: error.code });
    throw new Error('تعذر التحقق من حد استخدام المساعد حاليًا.');
  }

  return data === true;
}
