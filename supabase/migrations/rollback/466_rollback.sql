-- Rollback de 466. Borra el historial de correos manuales (los correos ya salieron).
DROP TABLE IF EXISTS public.admin_emails;
NOTIFY pgrst, 'reload schema';
