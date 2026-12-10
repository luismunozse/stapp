-- ============================================================================
-- Rollback de la 432
-- ============================================================================
-- Un archivo por vez: node scripts/db-run.mjs supabase/migrations/rollback/432_rollback.sql
-- (dry-run por defecto, --apply para confirmar). Sin BEGIN/COMMIT a proposito.
--
-- 1. pagar_fiado_cuenta_corriente vuelve a la definicion de la 268, byte a
--    byte (sin tope: cada cobro externo vuelve a sumar al saldo aunque no haya
--    deuda). La 268 no tenia COMMENT: se borra el de la 432.
-- 2. facturas.venta_id vuelve a ser UNIQUE. FALLA si alguna venta ya tiene un
--    remito anulado y otro nuevo (dos filas con el mismo venta_id): en ese
--    caso hay que decidir a mano que hacer con el anulado antes de volver al
--    UNIQUE. Para listarlas:
--      SELECT venta_id, COUNT(*) FROM facturas
--       WHERE venta_id IS NOT NULL GROUP BY venta_id HAVING COUNT(*) > 1;
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION pagar_fiado_cuenta_corriente(
  p_org_id TEXT,
  p_cliente_id TEXT,
  p_monto DECIMAL,
  p_referencia_tipo TEXT,
  p_referencia_id TEXT,
  p_usuario_id TEXT DEFAULT NULL,
  p_observaciones TEXT DEFAULT NULL,
  p_sucursal_id TEXT DEFAULT NULL
) RETURNS JSONB AS $$
DECLARE
  v_saldo_actual DECIMAL;
  v_nuevo_saldo DECIMAL;
  v_mov_id TEXT;
BEGIN
  SELECT saldo_cuenta INTO v_saldo_actual
  FROM clientes
  WHERE id = p_cliente_id AND organization_id = p_org_id
  FOR UPDATE;

  IF v_saldo_actual IS NULL THEN
    RAISE EXCEPTION 'Cliente no encontrado';
  END IF;

  v_nuevo_saldo := COALESCE(v_saldo_actual, 0) + p_monto;

  INSERT INTO cuenta_corriente (
    organization_id, cliente_id, tipo, monto, saldo_posterior,
    referencia_tipo, referencia_id, usuario_id, observaciones,
    sucursal_id
  ) VALUES (
    p_org_id, p_cliente_id, 'PAGO', p_monto, v_nuevo_saldo,
    p_referencia_tipo, p_referencia_id, p_usuario_id,
    COALESCE(p_observaciones, 'Pago de fiado'),
    p_sucursal_id
  ) RETURNING id INTO v_mov_id;

  UPDATE clientes SET saldo_cuenta = v_nuevo_saldo WHERE id = p_cliente_id;

  RETURN jsonb_build_object('id', v_mov_id, 'saldoAnterior', v_saldo_actual, 'saldoNuevo', v_nuevo_saldo);
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION pagar_fiado_cuenta_corriente(TEXT, TEXT, DECIMAL, TEXT, TEXT, TEXT, TEXT, TEXT) IS NULL;

ALTER TABLE facturas ADD CONSTRAINT facturas_venta_id_key UNIQUE (venta_id);
DROP INDEX IF EXISTS facturas_venta_id_activa_uniq;
DROP INDEX IF EXISTS facturas_venta_id_idx;

NOTIFY pgrst, 'reload schema';
