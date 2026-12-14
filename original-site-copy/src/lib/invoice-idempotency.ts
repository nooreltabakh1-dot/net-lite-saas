export type InvoiceCreationPayload = {
  customer_id: string;
  subscription_id: string | null;
  amount: number;
  due_date: string;
  billing_period: string | null;
  payment_notes: string;
};

export function normalizeInvoiceCreationPayload(input: InvoiceCreationPayload): InvoiceCreationPayload {
  return {
    customer_id: input.customer_id,
    subscription_id: input.subscription_id || null,
    amount: Number(input.amount) || 0,
    due_date: input.due_date,
    billing_period: input.billing_period || null,
    payment_notes: (input.payment_notes ?? "").trim(),
  };
}

export function invoiceCreationSignature(input: InvoiceCreationPayload): string {
  const normalized = normalizeInvoiceCreationPayload(input);
  return JSON.stringify([
    normalized.customer_id,
    normalized.subscription_id,
    normalized.amount,
    normalized.due_date,
    normalized.billing_period,
    normalized.payment_notes,
  ]);
}

export function invoiceCreationPayloadMatches(
  existing: InvoiceCreationPayload,
  requested: InvoiceCreationPayload,
): boolean {
  return invoiceCreationSignature(existing) === invoiceCreationSignature(requested);
}
