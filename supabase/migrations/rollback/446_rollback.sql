-- Rollback de garantias_costo_recupero (446).
--
-- OJO: borra los reclamos al proveedor cargados. Revertir antes el código que
-- los usa. No toca la 445 (si también se revierte, esta va primero).

SET LOCAL lock_timeout = '3s';

DROP FUNCTION IF EXISTS public.costos_garantias(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT);
DROP TABLE IF EXISTS public.reclamos_proveedor;
DROP FUNCTION IF EXISTS public.reclamos_proveedor_validar();
