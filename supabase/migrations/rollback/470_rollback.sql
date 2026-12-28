-- Rollback de 470. Borra los mantenimientos programados. Las órdenes que ya generaron quedan,
-- sin el dato de que salieron de uno.
-- Con el código nuevo desplegado, volver primero al deploy anterior.
SET LOCAL lock_timeout = '3s';
DROP INDEX IF EXISTS public.ordenes_servicio_mantenimiento_uidx;
ALTER TABLE public.ordenes_servicio
  DROP COLUMN IF EXISTS mantenimiento_fecha,
  DROP COLUMN IF EXISTS mantenimiento_id;
DROP TABLE IF EXISTS public.mantenimientos;
NOTIFY pgrst, 'reload schema';
