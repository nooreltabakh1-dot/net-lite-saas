-- A SELECT policy is required by PostgREST while constructing INSERT RETURNING.
-- Explicitly deny anonymous reads; the next migration moves writes behind an RPC.
CREATE POLICY "anonymous cannot read tenant applications"
  ON public.tenant_applications
  FOR SELECT TO anon
  USING (false);
