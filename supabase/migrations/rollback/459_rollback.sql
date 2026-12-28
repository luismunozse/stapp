-- Rollback de 459: el reclamo vuelve a quedar ACEPTADO si se cancela el re-ingreso.
SET LOCAL lock_timeout = '3s';

DROP TRIGGER IF EXISTS reclamos_garantia_seguir_cancelacion ON ordenes_servicio;
DROP FUNCTION IF EXISTS public.reclamos_garantia_seguir_cancelacion();
