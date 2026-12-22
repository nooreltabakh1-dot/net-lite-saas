import { supabaseAdmin } from "@/integrations/supabase/client.server";

/**
 * Android push through Firebase Cloud Messaging (HTTP v1).
 * Needs one Cloudflare secret, FCM_SERVICE_ACCOUNT_JSON, holding the Firebase
 * service account key (project net-lite-ea60d). Without it this module is inert.
 */

type ServiceAccount = { project_id: string; client_email: string; private_key: string; token_uri?: string };
type FcmMessage = { title: string; body: string; url?: string };

function serviceAccount(): ServiceAccount | null {
  const raw = process.env["FCM_SERVICE_ACCOUNT_JSON"];
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as ServiceAccount;
    if (!parsed.project_id || !parsed.client_email || !parsed.private_key) return null;
    return parsed;
  } catch {
    return null;
  }
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemToPkcs8(pem: string): ArrayBuffer {
  const body = pem.replace(/-----BEGIN PRIVATE KEY-----/, "").replace(/-----END PRIVATE KEY-----/, "").replace(/\s+/g, "");
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

let cachedToken: { value: string; expiresAt: number } | null = null;

async function accessToken(account: ServiceAccount): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.value;
  const now = Math.floor(Date.now() / 1000);
  const tokenUri = account.token_uri || "https://oauth2.googleapis.com/token";
  const header = base64Url(new TextEncoder().encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const claims = base64Url(new TextEncoder().encode(JSON.stringify({
    iss: account.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: tokenUri,
    iat: now,
    exp: now + 3600,
  })));
  const unsigned = `${header}.${claims}`;
  const key = await crypto.subtle.importKey("pkcs8", pemToPkcs8(account.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  const assertion = `${unsigned}.${base64Url(new Uint8Array(signature))}`;
  const response = await fetch(tokenUri, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
  });
  if (!response.ok) throw new Error("تعذر الحصول على صلاحية إرسال الإشعارات");
  const data = await response.json() as { access_token: string; expires_in: number };
  cachedToken = { value: data.access_token, expiresAt: Date.now() + data.expires_in * 1000 };
  return cachedToken.value;
}

/** Sends one notification to every Android device registered for this user. */
export async function sendFcmToUser(userId: string, message: FcmMessage): Promise<number> {
  const account = serviceAccount();
  if (!account) return 0;
  const db = supabaseAdmin as unknown as { from: (table: string) => any };
  const { data: rows, error } = await db.from("fcm_tokens").select("token").eq("user_id", userId);
  if (error || !rows?.length) return 0;
  const bearer = await accessToken(account);
  const url = message.url && message.url.startsWith("/") && !message.url.startsWith("//") ? message.url : "/dashboard";
  let sent = 0;
  for (const row of rows as { token: string }[]) {
    const response = await fetch(`https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`, {
      method: "POST",
      headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
      body: JSON.stringify({
        message: {
          token: row.token,
          notification: { title: message.title.slice(0, 160), body: message.body.slice(0, 500) },
          data: { url },
          android: { priority: "HIGH", notification: { channel_id: "net_lite_notifications" } },
        },
      }),
    });
    if (response.ok) { sent++; continue; }
    const detail = await response.text().catch(() => "");
    if (response.status === 404 || detail.includes("UNREGISTERED")) {
      await db.from("fcm_tokens").delete().eq("token", row.token);
    }
  }
  return sent;
}
