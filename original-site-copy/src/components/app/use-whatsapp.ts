import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { sendWhatsapp } from "@/lib/whatsapp.functions";
import { markRequestSent } from "@/lib/actions";
import { refreshData, settingsQuery } from "@/lib/data";
import { whatsappLink } from "@/lib/rules";

export type WaKind = "payment_request" | "booking" | "paid" | "test" | "custom";
export interface WaMessage {
  phone: string;
  text: string;
  kind: WaKind;
  customerId?: string | null;
  invoiceIds?: string[];
}

/**
 * Sends WhatsApp messages directly through Net Lite when enabled in settings,
 * otherwise (or on failure, if the user chooses) opens the chat with the text ready.
 */
export function useWhatsApp() {
  const { data: settings } = useQuery(settingsQuery());
  const send = useServerFn(sendWhatsapp);
  const qc = useQueryClient();
  const [sending, setSending] = useState(false);
  const direct = settings?.whatsapp_direct ?? true;

  function openChat(m: WaMessage) {
    const link = whatsappLink(m.phone, m.text);
    if (!link) return void toast.error("لا يوجد رقم واتساب صحيح");
    window.open(link, "_blank", "noopener");
    if (m.kind === "payment_request" && m.invoiceIds?.length)
      void markRequestSent(m.invoiceIds).then(() => refreshData(qc, ["invoices"]));
  }

  /** Sends through Net Lite without UI toasts and preserves duplicate detection for booking messages. */
  async function sendWithResult(m: WaMessage): Promise<{ error: string; duplicate: boolean }> {
    try {
      const r = await send({ data: { to: m.phone, text: m.text, kind: m.kind, customerId: m.customerId ?? null, invoiceIds: m.invoiceIds ?? [] } });
      return { error: r.ok ? "" : r.error || "تعذر الإرسال", duplicate: !!r.duplicate };
    } catch (e) {
      console.error(e);
      return { error: "تعذر إرسال الرسالة من خلال نت لايت. حاول مرة أخرى.", duplicate: false };
    }
  }

  /** Sends through Net Lite without UI toasts. Returns error text ('' on success). */
  async function sendSilently(m: WaMessage): Promise<string> {
    return (await sendWithResult(m)).error;
  }

  /** Main entry used by buttons. `forceDirect` sends through Net Lite even if direct mode is off. */
  async function sendMessage(m: WaMessage, opts: { forceDirect?: boolean; quiet?: boolean } = {}): Promise<boolean> {
    if (!(direct || opts.forceDirect)) {
      openChat(m);
      return true;
    }
    setSending(true);
    const tid = toast.loading("جارٍ الإرسال على واتساب...");
    try {
      const result = await sendWithResult(m);
      await refreshData(qc, ["invoices", "settings"]);
      if (!result.error) {
        if (opts.quiet) toast.dismiss(tid);
        else if (result.duplicate) toast.info("تم إرسال تأكيد هذا الحجز مسبقًا — لم تُرسل رسالة مكررة", { id: tid });
        else toast.success("تم إرسال الرسالة على واتساب ✅", { id: tid });
        return true;
      }
      toast.error(result.error, {
        id: tid,
        duration: 10000,
        action: m.kind === "test" ? undefined : { label: "فتح واتساب", onClick: () => openChat(m) },
      });
      return false;
    } finally {
      setSending(false);
    }
  }

  return { sendMessage, sendSilently, openChat, sending, direct, settings };
}
