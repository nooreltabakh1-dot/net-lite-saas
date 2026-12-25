import { Copy, Loader2, MessageCircle, Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { copyText } from "./common";
import { useWhatsApp } from "./use-whatsapp";
import type { InvoiceWithRefs } from "@/lib/data";
import { paymentMessage } from "@/lib/messages";
import { isInsideNetLiteApp, whatsappChooserUrl, whatsappLink } from "@/lib/rules";

/** Send a payment request on WhatsApp (directly through Net Lite, or opens the chat) and record that it was sent. */
export function PaymentRequestButtons({ name, phone, invoices, customerId }: { name: string; phone: string; invoices: InvoiceWithRefs[]; customerId?: string }) {
  const wa = useWhatsApp();
  const text = paymentMessage(wa.settings, name, invoices);
  const cid = customerId ?? invoices[0]?.customer_id ?? null;
  return (
    <div className="grid grid-cols-[1fr_auto] gap-2 sm:flex sm:flex-wrap">
      <Button
        variant="whatsapp"
        disabled={wa.sending}
        onClick={() => {
          if (!whatsappLink(phone)) return void toast.error("لا يوجد رقم واتساب صحيح لهذا العميل");
          void wa.sendMessage({ phone, text, kind: "payment_request", customerId: cid, invoiceIds: invoices.map((i) => i.id) });
        }}
      >
        {wa.sending ? <Loader2 className="animate-spin" /> : <Send />} إرسال طلب دفع
      </Button>
      <Button variant="outline" onClick={() => copyText(text, "تم نسخ نص الرسالة")} aria-label="نسخ النص">
        <Copy /> <span className="hidden sm:inline">نسخ النص</span>
      </Button>
    </div>
  );
}

/** Reads, once per session, whether this page is the Android app's own view. */
function runningInsideApp(): boolean {
  if (typeof document === "undefined") return false;
  try {
    if (isInsideNetLiteApp(document.referrer, sessionStorage.getItem("nl-app"))) {
      sessionStorage.setItem("nl-app", "1");
      return true;
    }
  } catch {
    // Private mode or blocked storage: the browser path still works.
  }
  return false;
}

/**
 * The green WhatsApp button on a customer.
 *
 * One link, handed to the phone. On Android the link is an intent with no
 * package set, so the phone puts up its own chooser and the merchant picks
 * WhatsApp or WhatsApp Business himself; the plain https link used to be
 * swallowed by whichever app Android treated as the default.
 */
export function WhatsAppIconLink({ phone, text }: { phone: string; text?: string }) {
  const userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent;
  const link = whatsappChooserUrl(phone, text, userAgent, runningInsideApp());
  if (!link) return null;
  return (
    <a
      href={link}
      target="_blank"
      rel="noreferrer"
      className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-success text-success-foreground"
      aria-label="فتح واتساب"
      title="فتح واتساب"
      onClick={(e) => e.stopPropagation()}
    >
      <MessageCircle className="size-5" />
    </a>
  );
}
