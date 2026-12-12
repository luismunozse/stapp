-- ============================================================================
-- 437: corrige el saldo a favor fantasma que quedo antes de la 432
-- ============================================================================
-- Un archivo por vez: node scripts/db-run.mjs supabase/migrations/437_...sql
-- (dry-run por defecto, --apply para confirmar). Sin BEGIN/COMMIT: el runner
-- envuelve el archivo en una transaccion.
--
-- PROBLEMA
-- Antes de la 432, pagar_fiado_cuenta_corriente acreditaba todo el cobro de
-- una orden entregada aunque el CARGO de fiado fuera menor (cargado con el
-- presupuesto chico, o nunca creado). El cliente pago exactamente el costo
-- final, pero la cuenta corriente le quedo con saldo a favor que no existe.
-- Diagnostico del 2026-12-12: 29 referencias, todas ORDEN, ninguna con USO
-- posterior (nadie gasto ese saldo), saldo de cada cliente = suma de sus
-- sobrantes. La 432 frena casos nuevos (no hubo ninguno desde el 2026-12-10).
--
-- CORRECCION
-- Por cada (cliente, orden) con PAGO y mas PAGO+AJUSTE que CARGO vigente, un
-- AJUSTE negativo por el sobrante, con la observacion que lo explica. Topes:
--   - nunca deja al cliente en deuda: el ajuste es como mucho su saldo actual;
--   - se excluye un cliente (c6a0c96cd181e3fdb2f08c23f) cuyo taller ya saldo
--     otras dos ordenes contra ese saldo fantasma: ajustarlo lo dejaria en
--     deuda. Se resuelve aparte, con el taller.
-- Idempotente: al correr de nuevo el sobrante ya es 0 y no inserta nada.
--
-- Rollback: rollback/437_rollback.sql (borra los AJUSTE con esta observacion y
-- devuelve el saldo).
-- ============================================================================

DO $$
DECLARE
  r RECORD;
  v_saldo DECIMAL;
  v_ajuste DECIMAL;
  v_n INT := 0;
  v_total DECIMAL := 0;
BEGIN
  FOR r IN
    SELECT cc.organization_id, cc.cliente_id, cc.referencia_tipo, cc.referencia_id,
           SUM(cc.monto) FILTER (WHERE cc.tipo IN ('CARGO','PAGO','AJUSTE')
                                   AND (cc.tipo <> 'CARGO' OR cc.revertido_at IS NULL)) AS sobrante,
           os.numero_orden
      FROM cuenta_corriente cc
      LEFT JOIN ordenes_servicio os
        ON cc.referencia_tipo = 'ORDEN' AND os.id = cc.referencia_id
     WHERE cc.referencia_tipo IN ('VENTA', 'ORDEN')
       AND cc.cliente_id <> 'c6a0c96cd181e3fdb2f08c23f'
     GROUP BY cc.organization_id, cc.cliente_id, cc.referencia_tipo, cc.referencia_id, os.numero_orden
    HAVING SUM(cc.monto) FILTER (WHERE cc.tipo IN ('CARGO','PAGO','AJUSTE')
                                   AND (cc.tipo <> 'CARGO' OR cc.revertido_at IS NULL)) > 0.009
       AND COUNT(*) FILTER (WHERE cc.tipo = 'PAGO') > 0
     ORDER BY cc.cliente_id, cc.referencia_id
  LOOP
    SELECT saldo_cuenta INTO v_saldo
      FROM clientes
     WHERE id = r.cliente_id AND organization_id = r.organization_id
       FOR UPDATE;

    v_ajuste := LEAST(r.sobrante, GREATEST(COALESCE(v_saldo, 0), 0));
    IF v_ajuste <= 0 THEN
      RAISE NOTICE '437: salteado cliente % ref % (saldo %, sobrante %)',
        r.cliente_id, r.referencia_id, v_saldo, r.sobrante;
      CONTINUE;
    END IF;

    INSERT INTO cuenta_corriente (
      organization_id, cliente_id, tipo, monto, saldo_posterior,
      referencia_tipo, referencia_id, numero_referencia, observaciones
    ) VALUES (
      r.organization_id, r.cliente_id, 'AJUSTE', -v_ajuste, v_saldo - v_ajuste,
      r.referencia_tipo, r.referencia_id, r.numero_orden::TEXT,
      'Corrección: saldo a favor generado por error al cobrar la orden'
        || COALESCE(' #' || r.numero_orden, '')
        || '. El cobro coincidió con el costo final; no hubo pago de más.'
    );

    UPDATE clientes SET saldo_cuenta = v_saldo - v_ajuste WHERE id = r.cliente_id;

    v_n := v_n + 1;
    v_total := v_total + v_ajuste;
  END LOOP;

  RAISE NOTICE '437: % ajustes, total %', v_n, v_total;
END $$;
