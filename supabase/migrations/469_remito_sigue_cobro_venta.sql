-- ============================================================================
-- 469: el remito de una venta refleja lo cobrado en la venta
-- ============================================================================
-- Un archivo por vez: node scripts/db-run.mjs supabase/migrations/469_...sql
-- (dry-run por defecto, --apply para confirmar). Sin BEGIN/COMMIT a proposito:
-- el runner envuelve el archivo en una transaccion.
-- Rollback: rollback/469_rollback.sql. Pruebas: verify/469_probes.sql.
--
-- ORDEN DE DESPLIEGUE: indistinto. No hay codigo que dependa de esto: el PDF y
-- el listado de remitos ya leen facturas.monto_abonado y facturas.estado_pago.
--
-- PROBLEMA
-- El remito de una venta copia monto_abonado y estado_pago al generarse
-- (crear_factura_venta_atomica, 292) y nadie los vuelve a tocar. Caso real: el
-- taller vende a pagar despues, imprime el remito con el saldo pendiente y,
-- cuando el cliente paga, registra el pago en la venta. La venta queda PAGADO y
-- el remito sigue en PENDIENTE para siempre. La 417 resolvio lo mismo para las
-- ordenes y dejo las ventas afuera.
--
-- REGLA (la venta manda; mismo calculo que registrar_pagos_venta_atomica 331 y
-- saldoPendienteVenta en lib/db-utils.ts)
--   monto_abonado = LEAST(total, abonado de la venta + lo que las devoluciones
--                   descontaron de la deuda)
--   estado_pago   = PAGADO / PAGADO_PARCIAL / PENDIENTE segun ese monto.
-- Se suma lo descontado por devoluciones porque el PDF calcula el saldo como
-- total - monto_abonado: sin eso el remito pediria plata que ya no se debe.
-- No se tocan remitos ANULADA, remitos con total <= 0 ni remitos de ventas
-- anuladas (historicos: hoy una venta con remito vigente no se puede anular).
--
-- TRIGGER DE VENTAS SIN "WHEN" A PROPOSITO: una devolucion que descuenta deuda
-- (460/445) vuelve a escribir estado_pago con el mismo valor (PAGADO_PARCIAL ->
-- PAGADO_PARCIAL) y no toca monto_abonado. Con un WHEN de "si cambio" el remito
-- no se enteraria. La funcion ya evita escribir cuando nada cambia.
--
-- RECURSION: no hay. Cambiar facturas.estado_pago dispara
-- facturas_estado_recalcular_cobro (345), que sin orden_id no hace nada. Ningun
-- trigger de facturas escribe en ventas.
--
-- CONCURRENCIA: cobrar bloquea la venta FOR UPDATE y generar el remito la
-- bloquea por la FK de venta_id, asi que van uno despues del otro. El trigger de
-- alta vuelve a leer la venta por si se cobro mientras se generaba el remito.
--
-- SIN DINERO NUEVO: no inserta en pagos_venta, pagos_parciales,
-- movimientos_caja ni cuenta_corriente. Los reportes de ingresos leen remitos
-- solo a traves de ordenes_servicio, asi que un remito de venta que pasa a
-- PAGADO no se cuenta dos veces.
--
-- VERIFICACION POSTERIOR: 0 filas en
--   SELECT f.id FROM facturas f JOIN ventas v ON v.id = f.venta_id
--    WHERE f.estado_pago::text <> 'ANULADA' AND v.estado::text <> 'ANULADA'
--      AND f.total > 0 AND f.estado_pago::text <> v.estado_pago;
-- y 2 filas en
--   SELECT tgname FROM pg_trigger
--    WHERE tgname IN ('ventas_sincroniza_remito', 'facturas_alta_sincroniza_remito_venta');
-- ----------------------------------------------------------------------------

-- Crear un trigger bloquea las escrituras de la tabla: si no consigue el
-- bloqueo en 3 s corta sin cambiar nada y se reintenta.
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

-- 1. Lleva lo cobrado de la venta a su remito vigente.
CREATE OR REPLACE FUNCTION sincronizar_remito_venta(p_venta_id TEXT)
RETURNS INTEGER AS $$
DECLARE
  v_filas INTEGER;
BEGIN
  WITH calc AS (
    SELECT f.id,
           f.total,
           LEAST(
             f.total,
             GREATEST(
               COALESCE(v.monto_abonado, 0)
               + COALESCE((SELECT SUM(d.monto_aplicado_deuda)
                             FROM devoluciones_venta d
                            WHERE d.venta_id = v.id), 0),
               0
             )
           ) AS abonado
      FROM facturas f
      JOIN ventas v ON v.id = f.venta_id
     WHERE f.venta_id = p_venta_id
       AND f.estado_pago::text <> 'ANULADA'
       AND f.total > 0
       AND v.estado::text <> 'ANULADA'
  ), nuevo AS (
    SELECT id, abonado,
           CASE WHEN abonado >= total THEN 'PAGADO'
                WHEN abonado > 0      THEN 'PAGADO_PARCIAL'
                ELSE                       'PENDIENTE' END AS estado
      FROM calc
  )
  UPDATE facturas f
     SET monto_abonado = n.abonado,
         estado_pago   = n.estado::estado_pago
    FROM nuevo n
   WHERE f.id = n.id
     AND (COALESCE(f.monto_abonado, 0) IS DISTINCT FROM n.abonado
          OR f.estado_pago::text IS DISTINCT FROM n.estado);

  GET DIAGNOSTICS v_filas = ROW_COUNT;
  RETURN v_filas;
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION sincronizar_remito_venta(TEXT) IS
  'Remito de la venta = lo cobrado en la venta mas lo que las devoluciones descontaron de la deuda, con tope en el total. Ver migracion 469.';

-- 2. Cada pago (o devolucion que descuenta deuda) de la venta llega al remito.
CREATE OR REPLACE FUNCTION trg_ventas_sincroniza_remito()
RETURNS TRIGGER AS $$
BEGIN
  PERFORM sincronizar_remito_venta(NEW.id);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS ventas_sincroniza_remito ON ventas;
CREATE TRIGGER ventas_sincroniza_remito
  AFTER UPDATE OF monto_abonado, estado_pago ON ventas
  FOR EACH ROW
  EXECUTE FUNCTION trg_ventas_sincroniza_remito();

-- 3. El remito nace con lo cobrado en ese momento, no con lo que leyo la API.
CREATE OR REPLACE FUNCTION trg_facturas_alta_sincroniza_remito_venta()
RETURNS TRIGGER AS $$
BEGIN
  PERFORM sincronizar_remito_venta(NEW.venta_id);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS facturas_alta_sincroniza_remito_venta ON facturas;
CREATE TRIGGER facturas_alta_sincroniza_remito_venta
  AFTER INSERT ON facturas
  FOR EACH ROW
  WHEN (NEW.venta_id IS NOT NULL)
  EXECUTE FUNCTION trg_facturas_alta_sincroniza_remito_venta();

-- 4. Remitos existentes (2026-12-28: ninguno desfasado en ventas vigentes).
DO $$
DECLARE
  v_total INTEGER := 0;
  v_venta TEXT;
BEGIN
  FOR v_venta IN
    SELECT DISTINCT venta_id FROM facturas
     WHERE venta_id IS NOT NULL AND estado_pago::text <> 'ANULADA'
  LOOP
    v_total := v_total + sincronizar_remito_venta(v_venta);
  END LOOP;
  RAISE NOTICE 'remitos_de_venta_sincronizados = %', v_total;
END;
$$;
