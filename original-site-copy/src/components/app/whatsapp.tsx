import { Briefcase, Copy, Loader2, MessageCircle, Send } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { copyText } from "./common";
import { useWhatsApp } from "./use-whatsapp";
import type { InvoiceWithRefs } from "@/lib/data";
import { paymentMessage } from "@/lib/messages";
import { isAndroidDevice, whatsappAppUrl, whatsappLink, type WhatsAppApp } from "@/lib/rules";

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

/**
 * The green WhatsApp button on a customer.
 *
 * A phone with both WhatsApp apps installed opens whichever one it treats as
 * the default, so one link left the merchant with no way to send from the
 * other. Tapping the button now asks which one, and each answer opens that
 * app: on Android the link names the package, so the choice is real; a phone
 * without the chosen app falls back to the ordinary link.
 */
export function WhatsAppIconLink({ phone, text }: { phone: string; text?: string }) {
  const link = whatsappLink(phone, text);
  if (!link) return null;
  const userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent;
  const android = isAndroidDevice(userAgent);
  const urlFor = (app: WhatsAppApp) => whatsappAppUrl(phone, text, app, userAgent) ?? link;
  const options: { app: WhatsAppApp; label: string; hint: string; icon: typeof MessageCircle }[] = [
    { app: "personal", label: "واتساب", hint: "التطبيق العادي", icon: MessageCircle },
    { app: "business", label: "واتساب الأعمال", hint: "WhatsApp Business", icon: Briefcase },
  ];
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-success text-success-foreground"
          aria-label="فتح واتساب — اختار التطبيق"
          title="فتح واتساب"
          onClick={(e) => e.stopPropagation()}
        >
          <MessageCircle className="size-5" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-60 p-1" onClick={(e) => e.stopPropagation()}>
        <p className="px-2 py-1.5 text-xs text-muted-foreground">
          {android ? "تبعت الرسالة من أنهي واتساب؟" : "افتح واتساب"}
        </p>
        {options.map((option) => {
          const Icon = option.icon;
          return (
            <a
              key={option.app}
              href={urlFor(option.app)}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="flex items-center gap-2 rounded-md px-2 py-2 text-sm hover:bg-muted"
            >
              <Icon className="size-4 shrink-0 text-success" />
              <span className="flex min-w-0 flex-col">
                <span className="truncate font-medium">{option.label}</span>
                <span className="truncate text-xs text-muted-foreground">{option.hint}</span>
              </span>
            </a>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}
