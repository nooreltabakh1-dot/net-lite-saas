import { describe, expect, it } from "vitest";
import {
  invoiceCreationPayloadMatches,
  invoiceCreationSignature,
  normalizeInvoiceCreationPayload,
} from "./invoice-idempotency";

const payload = {
  customer_id: "10000000-0000-0000-0000-000000000001",
  subscription_id: "20000000-0000-0000-0000-000000000001",
  amount: 125,
  due_date: "2026-12-12",
  billing_period: "2026-12-15",
  payment_notes: "  تحويل بنكي  ",
};

describe("manual invoice idempotency", () => {
  it("normalizes optional links and payment notes before comparing retries", () => {
    expect(normalizeInvoiceCreationPayload(payload)).toEqual({
      ...payload,
      payment_notes: "تحويل بنكي",
    });
    expect(invoiceCreationPayloadMatches(payload, {
      ...payload,
      payment_notes: "تحويل بنكي",
    })).toBe(true);
  });

  it("produces the same signature for the same normalized invoice request", () => {
    expect(invoiceCreationSignature(payload)).toBe(invoiceCreationSignature({
      ...payload,
      payment_notes: "تحويل بنكي",
    }));
  });

  it("does not treat changed invoice details as a replay", () => {
    expect(invoiceCreationPayloadMatches(payload, {
      ...payload,
      amount: 150,
    })).toBe(false);
  });

  it("distinguishes a linked subscription from a one-off invoice", () => {
    expect(invoiceCreationPayloadMatches(payload, {
      ...payload,
      subscription_id: null,
      billing_period: null,
    })).toBe(false);
  });
});
