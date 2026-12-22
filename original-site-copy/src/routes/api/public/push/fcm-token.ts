import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

const bodySchema = z.object({
  token: z.string().min(20).max(4096),
  platform: z.literal('android').default('android'),
});

// Supabase SSR stores the session in sb-<ref>-auth-token, splitting long values
// into .0/.1... chunks and optionally prefixing the value with "base64-".
const AUTH_COOKIE_NAME = /^sb-[A-Za-z0-9_-]+-auth-token(?:\.\d+)?$/;

function decodeCookieValue(raw: string): string {
  const value = raw.trim();
  if (!value) return '';
  if (value.startsWith('base64-')) {
    const encoded = value
      .slice('base64-'.length)
      .replace(/-/g, '+')
      .replace(/_/g, '/');
    const padded = encoded + '='.repeat((4 - (encoded.length % 4)) % 4);
    try {
      const binary = atob(padded);
      const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
      return new TextDecoder().decode(bytes);
    } catch {
      return '';
    }
  }
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

// Pulls the access token out of the Supabase auth cookie, the same value the
// site's own SSR client keeps in that cookie. Returns '' when the cookie is
// missing, unreadable, or holds no token; the caller answers 401 in that case.
function accessTokenFromCookies(request: Request): string {
  const header = request.headers.get('cookie') || '';
  if (!header) return '';

  const groups = new Map<string, Map<number, string>>();
  for (const part of header.split(';')) {
    const equals = part.indexOf('=');
    if (equals === -1) continue;
    const name = part.slice(0, equals).trim();
    if (!AUTH_COOKIE_NAME.test(name)) continue;
    const dot = name.lastIndexOf('.');
    const base = dot === -1 ? name : name.slice(0, dot);
    const index = dot === -1 ? 0 : Number(name.slice(dot + 1));
    if (!Number.isInteger(index) || index < 0) continue;
    if (!groups.has(base)) groups.set(base, new Map());
    groups.get(base)!.set(index, part.slice(equals + 1));
  }

  for (const chunks of groups.values()) {
    const joined = [...chunks.entries()]
      .sort((left, right) => left[0] - right[0])
      .map(([, value]) => value)
      .join('');
    const decoded = decodeCookieValue(joined);
    if (!decoded) continue;
    try {
      const parsed = JSON.parse(decoded) as { access_token?: unknown };
      if (typeof parsed?.access_token === 'string' && parsed.access_token.split('.').length === 3) {
        return parsed.access_token;
      }
    } catch {
      // Not JSON - fall through and treat the value as a bare token.
    }
    if (decoded.split('.').length === 3) return decoded;
  }

  return '';
}

export const Route = createFileRoute('/api/public/push/fcm-token')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const header = request.headers.get('authorization') || '';
        const bearer = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
        const cookieToken = bearer ? '' : accessTokenFromCookies(request);
        const accessToken = bearer || cookieToken;
        if (!accessToken) {
          // Outcome only: never log cookie or token values.
          console.warn('[fcm-token] no usable session', bearer ? 'bearer_empty' : 'cookie_unusable');
          return Response.json({ error: 'غير مصرح' }, { status: 401 });
        }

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
