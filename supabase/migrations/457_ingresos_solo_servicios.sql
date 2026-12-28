-- ============================================================================
-- 457: contar como ingreso solo los servicios (opt-in por organización)
-- ============================================================================
-- organizations.ingresos_solo_servicios: con el interruptor prendido, el resumen
--   de ingresos muestra como número principal la mano de obra y aparte la
--   ganancia en repuestos. Apagado (default) el resumen queda igual que siempre.
--   Endpoint propio: /api/configuracion/ingresos.
-- items_cotizacion.clase: si el renglón del presupuesto es SERVICIO o REPUESTO.
--   NULL = nadie lo marcó; el reporte lo deduce (producto o servicio vinculado,
--   tipo de repuesto, "Mano de obra") y, si no puede, cuenta como servicio.
--
-- Aditiva y sin backfill: el código viejo no lee ninguna de las dos columnas.
-- Va ANTES del código: guardar un renglón con clase necesita la columna.
-- ============================================================================
SET LOCAL lock_timeout = '3s';

ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS ingresos_solo_servicios BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN organizations.ingresos_solo_servicios IS
  'Si es true, el resumen de ingresos usa como número principal solo los servicios (mano de obra) y muestra aparte la ganancia en repuestos. No afecta la caja. Default false.';

ALTER TABLE items_cotizacion
  ADD COLUMN IF NOT EXISTS clase TEXT
  CONSTRAINT items_cotizacion_clase_check CHECK (clase IN ('SERVICIO', 'REPUESTO'));

COMMENT ON COLUMN items_cotizacion.clase IS
  'SERVICIO o REPUESTO según lo marcó quien armó el presupuesto. NULL = sin marcar: el reporte lo deduce. Ver lib/reportes/clasificacion-ingresos.ts.';

NOTIFY pgrst, 'reload schema';
