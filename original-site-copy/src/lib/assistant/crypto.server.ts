const encoder = new TextEncoder();
async function encryptionKey(secret: string) { const bytes = await crypto.subtle.digest('SHA-256', encoder.encode(secret)); return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt','decrypt']); }
function base64(bytes: Uint8Array) { return btoa(Array.from(bytes, n => String.fromCharCode(n)).join('')); }
function bytes(value: string) { return Uint8Array.from(atob(value), c => c.charCodeAt(0)); }
export async function encryptApiKey(value: string, secret: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await encryptionKey(secret), encoder.encode(value));
  return `${base64(iv)}.${base64(new Uint8Array(encrypted))}`;
}
export async function decryptApiKey(value: string, secret: string) {
  const [iv, data] = value.split('.'); if (!iv || !data) throw new Error('تعذر قراءة إعدادات المفتاح');
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(iv) }, await encryptionKey(secret), bytes(data)));
}
