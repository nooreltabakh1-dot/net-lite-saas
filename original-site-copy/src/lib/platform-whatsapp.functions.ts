/**
 * Owner-only server functions for the platform WhatsApp connection, its
 * per-type switches and the message templates.
 *
 * The platform owner configures these; merchants never see them. Every handler
 * re-checks the owner role on the server, and the tables themselves are closed
 * to browser roles.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isPlatformWhatsAppTemplateKey } from "./whatsapp-notify-templates";

type Ctx = { supabase: { rpc: (name: string) => PromiseLike<{ data: any; error?: any }> } };

async function assertPlatformOwner(context: unknown): Promise<string> {
  const ctx = context as Ctx & { userId?: string };
  const owner = await ctx.supabase.rpc("is_owner");
  if (owner.error) throw new Error(owner.error.message);
  if (owner.data !== true) throw new Error("غير مصرح");
  const auth = await (ctx.supabase as unknown as { auth: { getUser: () => Promise<any> } }).auth.getUser();
  const userId = auth?.data?.user?.id;
  if (!userId) throw new Error("انتهت جلسة الدخول");
  return userId as string;
}

const templateKeySchema = z.string().refine(isPlatformWhatsAppTemplateKey, "نوع رسالة غير معروف");

export const getPlatformWhatsAppOverview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertPlatformOwner(context);
    const {
      readPlatformWhatsAppSettings,
      listPlatformWhatsAppTemplates,
      listPlatformWhatsAppSends,
    } = await import("./platform-whatsapp.server");
    const [settings, templates, sends] = await Promise.all([
      readPlatformWhatsAppSettings(),
      listPlatformWhatsAppTemplates(),
      listPlatformWhatsAppSends(30),
    ]);
    return {
      hasKey: !!process.env["OMDAA_API_KEY"],
      ownerAlertPhone: settings?.owner_alert_phone ?? "",
      connectionStatus: settings?.connection_status ?? "not_created",
      connectedPhone: settings?.connected_phone ?? "",
      connectedName: settings?.connected_name ?? "",
      hasSession: !!settings?.omdaa_session_id,
      enabledTypes: settings?.enabled_types ?? {},
      templates,
      sends,
    };
  });

export const connectPlatformWhatsApp = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertPlatformOwner(context);
    const { platformWhatsAppQr } = await import("./platform-whatsapp.server");
    return { qr: await platformWhatsAppQr() };
  });

export const refreshPlatformWhatsAppStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertPlatformOwner(context);
    const { refreshPlatformWhatsAppStatus: refresh } = await import("./platform-whatsapp.server");
    return refresh();
  });

export const disconnectPlatformWhatsAppConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertPlatformOwner(context);
    const { disconnectPlatformWhatsApp } = await import("./platform-whatsapp.server");
    return disconnectPlatformWhatsApp();
  });

export const savePlatformWhatsAppOwnerPhone = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { phone: string }) => z.object({ phone: z.string().max(30) }).parse(input))
  .handler(async ({ data, context }) => {
    const userId = await assertPlatformOwner(context);
    const { savePlatformWhatsAppSettings } = await import("./platform-whatsapp.server");
    const digits = (data.phone || "").replace(/[^\d+]/g, "");
    await savePlatformWhatsAppSettings({ owner_alert_phone: digits }, userId);
    return { ok: true, phone: digits };
  });

export const setPlatformWhatsAppTypeEnabled = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { key: string; enabled: boolean }) =>
    z.object({ key: templateKeySchema, enabled: z.boolean() }).parse(input))
  .handler(async ({ data, context }) => {
    const userId = await assertPlatformOwner(context);
    const { readPlatformWhatsAppSettings, savePlatformWhatsAppSettings } = await import("./platform-whatsapp.server");
    const settings = await readPlatformWhatsAppSettings();
    const enabledTypes = { ...(settings?.enabled_types ?? {}), [data.key]: data.enabled };
    await savePlatformWhatsAppSettings({ enabled_types: enabledTypes }, userId);
    return { ok: true, enabledTypes };
  });

export const savePlatformWhatsAppTemplate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { key: string; body: string }) =>
    z.object({ key: templateKeySchema, body: z.string().min(1).max(2000) }).parse(input))
  .handler(async ({ data, context }) => {
    const userId = await assertPlatformOwner(context);
    const { savePlatformWhatsAppTemplate: save } = await import("./platform-whatsapp.server");
    return save(data.key as Parameters<typeof save>[0], data.body, userId);
  });

export const resetPlatformWhatsAppTemplate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { key: string }) => z.object({ key: templateKeySchema }).parse(input))
  .handler(async ({ data, context }) => {
    await assertPlatformOwner(context);
    const { resetPlatformWhatsAppTemplate: reset } = await import("./platform-whatsapp.server");
    return reset(data.key as Parameters<typeof reset>[0]);
  });

export const previewPlatformWhatsAppTemplate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { key: string; body: string }) =>
    z.object({ key: templateKeySchema, body: z.string().max(2000) }).parse(input))
  .handler(async ({ data, context }) => {
    await assertPlatformOwner(context);
    const { previewTemplate, validateTemplateBody } = await import("./whatsapp-notify-templates");
    const validation = validateTemplateBody(data.key as never, data.body);
    if (!validation.ok) throw new Error(validation.message);
    return { text: previewTemplate(data.key as never, data.body) };
  });

export const sendPlatformWhatsAppTest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { to: string }) => z.object({ to: z.string().min(6).max(30) }).parse(input))
  .handler(async ({ data, context }) => {
    await assertPlatformOwner(context);
    const { readPlatformWhatsAppSettings, sendPlatformWhatsAppText } = await import("./platform-whatsapp.server");
    const { normalizeEgyptPhone } = await import("./rules");
    const settings = await readPlatformWhatsAppSettings();
    if (!settings?.omdaa_session_id || settings.connection_status !== "connected") {
      throw new Error("اربط واتساب المنصة أولًا من قسم رابط الواتساب.");
    }
    const to = normalizeEgyptPhone(data.to);
    if (to.length < 10) throw new Error("رقم واتساب غير صحيح");
    const result = await sendPlatformWhatsAppText(
      settings.omdaa_session_id,
      to,
      "رسالة اختبار من Net Lite — واتساب المنصة يعمل ✅",
    );
    if (!result.ok) throw new Error(result.error);
    return { ok: true };
  });
