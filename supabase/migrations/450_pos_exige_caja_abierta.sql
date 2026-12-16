-- ============================================================================
-- 450: exigir caja abierta para vender en el POS (opt-in por organización)
-- ============================================================================
-- Preferencia de la org, default apagado: mismo patrón que 408
-- (danos_recepcion_obligatorio), con su propio endpoint
-- /api/configuracion/caja en vez de pasar por la cascada de /api/configuracion.
--
-- Por qué existe: hoy el POS deja vender con la caja cerrada y solo muestra un
-- aviso. Esas ventas caen fuera de toda sesión y el efectivo no aparece en el
-- arqueo. Decisión del dueño (2026-12-16): un interruptor por organización
-- "Exigir caja abierta para vender", apagado para no cambiarle nada a quien
-- no usa la caja.
--
-- Con el interruptor prendido, POST /api/ventas rechaza la venta si no hay una
-- sesión ABIERTA en la sucursal donde cae la venta, y el POS deshabilita Cobrar.
--
-- Aditiva: el código viejo no la lee; el nuevo la lee con select("*") y una
-- columna ausente queda undefined = apagado.
-- ============================================================================
SET LOCAL lock_timeout = '3s';

ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS pos_exige_caja_abierta BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN organizations.pos_exige_caja_abierta IS
  'Si es true, no se puede registrar una venta (POST /api/ventas) sin una sesión de caja ABIERTA en la sucursal de la venta. Default false.';
