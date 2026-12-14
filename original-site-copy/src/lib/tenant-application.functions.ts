import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import {
  fingerprintClientIp,
  isTurnstileVerificationAccepted,
} from "./tenant-application-security";

const applicationInputSchema = z.object({
  contactName: z.string().trim().min(2).max(120),
  businessName: z.string().trim().min(2).max(160),
  email: z.string().trim().email().max(254),
  phone: z.string().trim().max(40),
  notes: z.string().trim().max(2000),
  turnstileToken: z.string().min(1).max(2048),
});

type ApplicationResult =
  | { ok: true; applicationId: string }
  | { ok: false; code: "rate_limited" | "verification_failed" | "verification_unavailable" | "service_unavailable" | "duplicate" | "invalid_data" | "submission_failed" };

export const submitTenantApplication = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => applicationInputSchema.parse(input))
  .handler(async ({ data }): Promise<ApplicationResult> => {
    const request = getRequest();
    const turnstileSecret = process.env["TURNSTILE_SECRET_KEY"]?.trim();
    if (!request || !turnstileSecret) {
      console.error("[Tenant application] required request or Turnstile secret is unavailable");
      return { ok: false, code: "service_unavailable" };
    }

    const clientIp = request.headers.get("cf-connecting-ip")?.trim();
    if (!clientIp || clientIp.length > 64) {
      console.warn("[Tenant application] trusted Cloudflare client IP header is missing");
      return { ok: false, code: "service_unavailable" };
    }

    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const ipFingerprint = await fingerprintClientIp(clientIp, turnstileSecret);
      const rateLimit = await (supabaseAdmin as any).rpc("consume_tenant_application_rate_limit", {
        p_ip_fingerprint: ipFingerprint,
      });

      if (rateLimit.error) {
        console.error("[Tenant application] rate limit check failed", { code: rateLimit.error.code });
        return { ok: false, code: "service_unavailable" };
      }
      if (rateLimit.data !== true) return { ok: false, code: "rate_limited" };

      let verificationResponse: Response;
      try {
        verificationResponse = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            secret: turnstileSecret,
            response: data.turnstileToken,
            remoteip: clientIp,
          }),
        });
      } catch (error) {
        console.warn("[Tenant application] Turnstile verification request failed", error);
        return { ok: false, code: "verification_unavailable" };
      }

      if (!verificationResponse.ok) return { ok: false, code: "verification_unavailable" };

      const verification = await verificationResponse.json() as {
        success?: boolean;
        hostname?: string;
        action?: string;
      };
      const expectedHostname = new URL(request.url).hostname.toLowerCase();
      if (!isTurnstileVerificationAccepted(verification, expectedHostname)) {
        return { ok: false, code: "verification_failed" };
      }

      const { data: applicationId, error } = await (supabaseAdmin as any).rpc("submit_tenant_application", {
        p_contact_name: data.contactName,
        p_business_name: data.businessName,
        p_email: data.email,
        p_phone: data.phone,
        p_notes: data.notes,
      });

      if (error?.code === "23505") return { ok: false, code: "duplicate" };
      if (error?.code === "22023") return { ok: false, code: "invalid_data" };
      if (error || typeof applicationId !== "string") {
        console.error("[Tenant application] submission failed", { code: error?.code ?? "missing_id" });
        return { ok: false, code: "submission_failed" };
      }

      return { ok: true, applicationId };
    } catch (error) {
      console.error("[Tenant application] server handler failed", error);
      return { ok: false, code: "service_unavailable" };
    }
  });
