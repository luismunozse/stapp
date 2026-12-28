-- Rollback de 467. Borrar una orden vuelve a recorrer estas tablas enteras.
SET LOCAL lock_timeout = '3s';
DROP INDEX IF EXISTS public.user_notifications_orden_idx;
DROP INDEX IF EXISTS public.notification_logs_garantia_idx;
DROP INDEX IF EXISTS public.cotizaciones_convertida_a_orden_idx;
DROP INDEX IF EXISTS public.cotizaciones_revision_de_idx;
