import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

const bodySchema = z.object({
  token: z.string().min(20).max(4096),
  platform: z.literal('android').default('android'),
});

export const Route = createFileRoute('/api/public/push/fcm-token')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const header = request.headers.get('authorization') || '';
        const accessToken = header.startsWith('Bearer ') ? header.slice(7) : '';
        if (!accessToken) return Response.json({ error: 'غير مصرح' }, { status: 401 });

        const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
        const { data: auth, error: authError } = await supabaseAdmin.auth.getUser(accessToken);
        if (authError || !auth?.user) return Response.json({ error: 'انتهت الجلسة؛ سجّل الدخول مرة أخرى' }, { status: 401 });

        const parsed = bodySchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return Response.json({ error: 'طلب غير صالح' }, { status: 400 });

        const { error } = await supabaseAdmin.from('fcm_tokens').upsert({
          user_id: auth.user.id,
          token: parsed.data.token,
          platform: parsed.data.platform,
          user_agent: (request.headers.get('user-agent') || '').slice(0, 500) || null,
          updated_at: new Date().toISOString(),
        }, { onConflict: 'token' });
        if (error) return Response.json({ error: 'تعذر حفظ رمز الإشعارات' }, { status: 500 });

        return Response.json({ ok: true });
      },
    },
  },
});
