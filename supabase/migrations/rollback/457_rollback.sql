-- Rollback de 457. Volver ANTES el código: el que guarda presupuestos escribe
-- items_cotizacion.clase cuando el renglón está marcado. Se pierden las marcas.
SET LOCAL lock_timeout = '3s';

ALTER TABLE items_cotizacion DROP COLUMN IF EXISTS clase;
ALTER TABLE organizations DROP COLUMN IF EXISTS ingresos_solo_servicios;

NOTIFY pgrst, 'reload schema';
