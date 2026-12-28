-- Rollback de 454. Borra las fichas de vehículos; las órdenes conservan su patente.
DROP TRIGGER IF EXISTS ordenes_vincular_vehiculo ON public.ordenes_servicio;
DROP FUNCTION IF EXISTS public.ordenes_vincular_vehiculo();
ALTER TABLE public.ordenes_servicio DROP COLUMN IF EXISTS vehiculo_id;
DROP TABLE IF EXISTS public.vehiculos;
DROP FUNCTION IF EXISTS public.normalizar_patente(TEXT);
