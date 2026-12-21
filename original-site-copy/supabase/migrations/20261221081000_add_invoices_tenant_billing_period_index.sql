CREATE INDEX IF NOT EXISTS invoices_tenant_id_billing_period_idx
  ON public.invoices (tenant_id, billing_period);
