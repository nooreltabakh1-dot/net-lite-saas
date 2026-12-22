-- The login form no longer tells "no account with this email" apart from "wrong password":
-- both answer with one generic message, so the page never confirms whether an email exists.
-- The existence check has no other caller, so it goes.
DROP FUNCTION IF EXISTS public.login_email_registered(text);
