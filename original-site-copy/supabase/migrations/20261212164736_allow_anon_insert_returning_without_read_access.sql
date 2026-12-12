-- PostgREST's INSERT response requires SELECT privilege to complete RETURNING.
-- RLS still denies anonymous reads; this temporary grant is superseded by the
-- restricted submission RPC migration that follows.
GRANT SELECT ON TABLE public.tenant_applications TO anon;
