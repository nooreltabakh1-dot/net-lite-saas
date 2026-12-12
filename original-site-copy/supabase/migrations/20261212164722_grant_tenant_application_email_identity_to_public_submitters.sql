-- The immutable email identity helper contains no data access or secrets.
-- The initial public insert path evaluates the helper for the expression index.
GRANT EXECUTE ON FUNCTION public.tenant_application_email_identity(text) TO anon, authenticated;
