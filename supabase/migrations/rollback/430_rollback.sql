-- Rollback de la 430: total_cobrado_orden vuelve a la 425, depositar_cuenta_corriente
-- a la 238 y cargar_deuda_cuenta_corriente a la 268; se borra
-- saldar_ordenes_cuenta_corriente. Los cobros_orden que ya haya creado el saldado
-- ('Saldado con la cuenta corriente del cliente') NO se borran: son cobros de la
-- orden con su plata en la cuenta. Para listarlos:
--   SELECT * FROM cobros_orden WHERE observaciones = 'Saldado con la cuenta corriente del cliente';

SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION total_cobrado_orden(p_orden_id TEXT)
RETURNS DECIMAL AS $$
  SELECT GREATEST(
    COALESCE((SELECT SUM(c.monto)
                FROM cobros_orden c
               WHERE c.orden_id = p_orden_id AND c.anulado = FALSE), 0),
    COALESCE((SELECT SUM(p.monto)
                FROM pagos_parciales p
                JOIN facturas f ON f.id = p.factura_id
               WHERE f.orden_id = p_orden_id
                 AND f.estado_pago::text <> 'ANULADA'
                 -- 425: la copia de la sena en el remito no cuenta si la sena
                 -- se cobro en la orden y ese cobro fue anulado.
                 AND NOT (
                   p.observaciones = 'Seña abonada al momento del ingreso'
                   AND EXISTS (SELECT 1 FROM cobros_orden s
                                WHERE s.orden_id = p_orden_id
                                  AND s.observaciones = 'Seña al ingreso del equipo'
                                  AND s.anulado = TRUE)
                   AND NOT EXISTS (SELECT 1 FROM cobros_orden s
                                    WHERE s.orden_id = p_orden_id
                                      AND s.observaciones = 'Seña al ingreso del equipo'
                                      AND s.anulado = FALSE)
                 )), 0)
  );
$$ LANGUAGE sql STABLE;

COMMENT ON FUNCTION total_cobrado_orden(TEXT) IS
  'GREATEST(cobros_orden no anulados, pagos_parciales de la factura no anulada). Ver migracion 345.';

CREATE OR REPLACE FUNCTION depositar_cuenta_corriente(
  p_org_id TEXT,
  p_cliente_id TEXT,
  p_monto DECIMAL,
  p_metodo_pago TEXT,
  p_numero_referencia TEXT DEFAULT NULL,
  p_observaciones TEXT DEFAULT NULL,
  p_usuario_id TEXT DEFAULT NULL,
  p_sucursal_id TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
  v_saldo_actual DECIMAL;
  v_nuevo_saldo DECIMAL;
  v_mov_id TEXT;
BEGIN
  -- Obtener saldo actual con lock
  SELECT saldo_cuenta INTO v_saldo_actual
  FROM clientes
  WHERE id = p_cliente_id AND organization_id = p_org_id
  FOR UPDATE;

  IF v_saldo_actual IS NULL THEN
    RAISE EXCEPTION 'Cliente no encontrado';
  END IF;

  v_nuevo_saldo := v_saldo_actual + p_monto;

  -- Crear movimiento
  INSERT INTO cuenta_corriente (
    organization_id, cliente_id, tipo, monto, saldo_posterior,
    metodo_pago, referencia_tipo, numero_referencia, observaciones, usuario_id,
    sucursal_id
  ) VALUES (
    p_org_id, p_cliente_id, 'DEPOSITO', p_monto, v_nuevo_saldo,
    p_metodo_pago, 'MANUAL', p_numero_referencia, p_observaciones, p_usuario_id,
    p_sucursal_id
  ) RETURNING id INTO v_mov_id;

  -- Actualizar saldo en clientes
  UPDATE clientes SET saldo_cuenta = v_nuevo_saldo WHERE id = p_cliente_id;

  RETURN jsonb_build_object(
    'id', v_mov_id,
    'saldoAnterior', v_saldo_actual,
    'saldoNuevo', v_nuevo_saldo
  );
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION cargar_deuda_cuenta_corriente(
  p_org_id TEXT,
  p_cliente_id TEXT,
  p_monto DECIMAL,
  p_referencia_tipo TEXT,
  p_referencia_id TEXT,
  p_usuario_id TEXT DEFAULT NULL,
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

  v_nuevo_saldo := COALESCE(v_saldo_actual, 0) - p_monto;

  INSERT INTO cuenta_corriente (
    organization_id, cliente_id, tipo, monto, saldo_posterior,
    referencia_tipo, referencia_id, usuario_id, observaciones,
    sucursal_id
  ) VALUES (
    p_org_id, p_cliente_id, 'CARGO', -p_monto, v_nuevo_saldo,
    p_referencia_tipo, p_referencia_id, p_usuario_id,
    'Cargo a cuenta corriente (saldo pendiente)',
    p_sucursal_id
  ) RETURNING id INTO v_mov_id;

  UPDATE clientes SET saldo_cuenta = v_nuevo_saldo WHERE id = p_cliente_id;

  RETURN jsonb_build_object('id', v_mov_id, 'saldoAnterior', v_saldo_actual, 'saldoNuevo', v_nuevo_saldo);
END;
$$ LANGUAGE plpgsql;

DROP FUNCTION IF EXISTS saldar_ordenes_cuenta_corriente(TEXT, TEXT, TEXT);
