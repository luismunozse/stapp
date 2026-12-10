-- ============================================================================
-- 430: cobros de orden pendientes (auditoria 2026-12-09, hallazgos 2.3 y 3.4)
-- ============================================================================
-- Un archivo por vez: node scripts/db-run.mjs supabase/migrations/430_...sql
-- (dry-run por defecto, --apply para confirmar). Sin BEGIN/COMMIT a proposito.
-- Requiere la 425 (total_cobrado_orden vigente) y la 388 (un solo CARGO vivo
-- por orden). Rollback: supabase/migrations/rollback/430_rollback.sql.
--
-- ---------------------------------------------------------------------------
-- 1. total_cobrado_orden: pagos viejos del remito + cobros nuevos de la orden
-- ---------------------------------------------------------------------------
-- PROBLEMA (2.3). La regla es GREATEST(cobros_orden, pagos_parciales) desde la
-- 345. Remito de $50 con $30 pagados desde el remito antes de la 417; hoy se
-- cobran los $20 que faltan (desde la 417 todo pago es cobros_orden):
-- GREATEST(20, 30) = 30 y siguen figurando $20 pendientes, cobrables de nuevo.
--
-- POR QUE NO SUMAR LOS DOS LIBROS SIN MAS. La 345 midio en prod 24 ordenes con
-- el pago completo cargado en los dos libros (mismo dinero dos veces), ademas
-- de la sena espejada. No hay columna que una un pago_parcial con el cobro que
-- duplica, asi que esas filas no se pueden separar de dos pagos distintos.
--
-- REGLA NUEVA (por fecha, sin adivinar):
--   desde  = el mas tardio entre el ultimo pago_parcial que cuenta y el
--            2026-10-12 00:00 -03 (la 345 se mergeo el 2026-10-11 22:35 y se
--            aplico antes del merge)
--   nuevos = cobros_orden no anulados con created_at > desde
--   total  = GREATEST(cobros_orden - nuevos, pagos_parciales) + nuevos
-- Un cobro posterior al ultimo pago del remito y a la 345 se registro contra
-- un pendiente que YA contaba esos pagos (total_cobrado los incluia desde la
-- 345, y desde la 417 nadie escribe pagos_parciales salvo la copia de la
-- sena): es plata nueva y se suma. Todo lo anterior queda bajo el GREATEST de
-- siempre, asi que las ordenes con el pago cargado dos veces no cambian.
-- Sin pagos_parciales: GREATEST(x, 0) + nuevos = todos los cobros, como hoy.
-- Sin cobros nuevos: el mismo GREATEST de la 425.
-- La copia de la sena (pagos_parciales) se crea al generar el remito, despues
-- del cobro de la sena: ese cobro queda siempre antes de "desde" y no se
-- duplica. Se conserva la exclusion de la 425 (sena anulada).
-- Un pago_parcial con fecha NULL cuenta como "infinito": ningun cobro es
-- posterior y la orden queda con la regla vieja.
--
-- LIMITE CONOCIDO: un pago hecho desde el remito ENTRE la 345 y la 417 despues
-- de un cobro de la orden sigue bajo el GREATEST (el remito no veia los
-- cobros: puede ser la misma plata). Si eran dos pagos distintos, esa orden
-- sigue mostrando pendiente de menos cobrado. Es lo que pasa hoy; no empeora.
--
-- No recalcula ordenes existentes. Para verlas antes de aplicar (con la
-- funcion nueva creada en una transaccion de prueba):
--
--   SELECT o.id, o.total_cobrado, total_cobrado_orden(o.id) AS nuevo
--     FROM ordenes_servicio o
--    WHERE EXISTS (SELECT 1 FROM pagos_parciales p JOIN facturas f ON f.id = p.factura_id
--                   WHERE f.orden_id = o.id AND f.estado_pago::text <> 'ANULADA')
--      AND COALESCE(o.total_cobrado, 0) <> total_cobrado_orden(o.id);
--   (despues: SELECT recalcular_estado_cobro(id) para cada una)
--
-- ---------------------------------------------------------------------------
-- 2. Deuda de orden saldada en la cuenta corriente (3.4)
-- ---------------------------------------------------------------------------
-- PROBLEMA. Entregar con saldo carga la deuda a la cuenta corriente (CARGO,
-- referencia ORDEN) y la orden queda PENDIENTE/PARCIAL. Si el cliente la paga
-- con un deposito a cuenta (o ya tenia saldo a favor cuando se le cargo), la
-- cuenta queda en cero pero la orden nunca pasa a COBRADO y la comision
-- (que solo mira COBRADO) no devenga.
--
-- CAMBIO. saldar_ordenes_cuenta_corriente(org, cliente, usuario): de las
-- ordenes del cliente con CARGO vivo y pendiente > 0, marca como cobrado lo
-- que el saldo de la cuenta demuestra pagado:
--   cubierto = deuda de esas ordenes - deuda de la cuenta (GREATEST(-saldo, 0))
-- donde la deuda de cada orden es su pendiente sin pasar de su CARGO. El
-- cubierto se reparte de la mas vieja a la mas nueva (fecha del CARGO). Se supone que lo
-- que todavia se debe en la cuenta es de las ordenes (y no de ventas fiadas):
-- nunca marca de mas. Cada parte es un cobros_orden CUENTA_CORRIENTE sin
-- movimiento de saldo (la plata ya entro con el deposito y ya esta en el
-- saldo) y observaciones 'Saldado con la cuenta corriente del cliente'.
-- Se llama:
--   * al final de depositar_cuenta_corriente (mismo deposito, misma
--     transaccion); la respuesta suma 'ordenesSaldadas';
--   * al final de cargar_deuda_cuenta_corriente cuando la referencia es una
--     ORDEN (entrega con saldo a favor, reparaciones express); la respuesta
--     suma 'ordenesSaldadas'.
-- Idempotente: con todo saldado no encuentra ordenes con pendiente.
--
-- Caja: el cobro sale con metodo Cuenta corriente, igual que un cobro pagado
-- con saldo (usar_cuenta_corriente). El efectivo ya entro como deposito.
-- Anular: la API no deja anular cobros de ordenes entregadas, y toda orden con
-- CARGO esta entregada.
--
-- LOCKS: el deposito bloquea cliente -> ordenes (recalcular_estado_cobro).
-- registrar_cobros_orden_atomica bloquea orden -> cliente. Un deposito y un
-- cobro simultaneos del mismo cliente pueden chocar (deadlock: Postgres aborta
-- uno con 40P01, no se pierde plata), el mismo caso ya documentado en la 345.
--
-- FUERA DE ALCANCE: otros creditos a la cuenta (devoluciones, pagos de ventas
-- fiadas) no disparan el saldado; el proximo deposito o cargo de orden si.
-- Revertir un CARGO cuya orden ya se saldo deja saldo a favor (igual que hoy
-- con una orden cobrada en efectivo despues de entregar).
--
-- Para ver candidatas (solo lectura; aproximado: mira cada orden sola, la
-- funcion reparte el saldo entre todas las del cliente):
--
--   SELECT o.organization_id, o.cliente_id, o.id, pendiente_orden(o.id) AS pendiente,
--          c.saldo_cuenta
--     FROM ordenes_servicio o
--     JOIN cuenta_corriente cc ON cc.organization_id = o.organization_id
--      AND cc.referencia_id = o.id AND cc.tipo = 'CARGO'
--      AND cc.referencia_tipo = 'ORDEN' AND cc.revertido_at IS NULL
--     JOIN clientes c ON c.id = o.cliente_id
--    WHERE o.estado_cobro IN ('PENDIENTE', 'PARCIAL')
--      AND pendiente_orden(o.id) > 0.005
--      AND c.saldo_cuenta > -pendiente_orden(o.id)
--    ORDER BY o.organization_id, o.cliente_id, cc.created_at;
--
-- Esta migracion no las salda: el saldado corre en el proximo deposito o
-- cargo de orden del cliente. Para saldarlas ya, por cliente:
--   SELECT saldar_ordenes_cuenta_corriente(<org>, <cliente>, NULL);
-- ============================================================================

SET LOCAL lock_timeout = '3s';

-- 1. -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION total_cobrado_orden(p_orden_id TEXT)
RETURNS DECIMAL AS $$
  WITH pagos AS (
    SELECT p.monto, p.fecha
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
       )
  ), remito AS (
    -- 430: los cobros posteriores a "desde" son plata nueva (ver cabecera).
    SELECT COALESCE(SUM(monto), 0) AS pagado,
           GREATEST(MAX(COALESCE(fecha, 'infinity'::timestamptz)),
                    TIMESTAMPTZ '2026-10-12 00:00:00-03') AS desde
      FROM pagos
  ), cobros AS (
    SELECT COALESCE(SUM(c.monto), 0) AS total,
           COALESCE(SUM(c.monto) FILTER (WHERE c.created_at > r.desde), 0) AS nuevos
      FROM cobros_orden c, remito r
     WHERE c.orden_id = p_orden_id AND c.anulado = FALSE
  )
  SELECT GREATEST(cobros.total - cobros.nuevos, remito.pagado) + cobros.nuevos
    FROM cobros, remito;
$$ LANGUAGE sql STABLE;

COMMENT ON FUNCTION total_cobrado_orden(TEXT) IS
  'GREATEST(cobros_orden anteriores, pagos_parciales del remito no anulado) + cobros_orden '
  'posteriores al ultimo pago del remito y a la 345. Ver migraciones 345, 425 y 430.';

-- 2. -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION saldar_ordenes_cuenta_corriente(
  p_org_id     TEXT,
  p_cliente_id TEXT,
  p_usuario_id TEXT DEFAULT NULL
) RETURNS JSONB AS $$
DECLARE
  v_saldo      DECIMAL;
  v_deuda      DECIMAL;
  v_disponible DECIMAL;
  v_aplicar    DECIMAL;
  v_orden      RECORD;
  v_saldadas   JSONB := '[]'::JSONB;
BEGIN
  SELECT saldo_cuenta INTO v_saldo
    FROM clientes
   WHERE id = p_cliente_id AND organization_id = p_org_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN v_saldadas;
  END IF;

  -- Ordenes con la deuda en la cuenta (CARGO vivo, uno por orden desde la 388).
  PERFORM 1
     FROM ordenes_servicio o
     JOIN cuenta_corriente cc
       ON cc.organization_id = o.organization_id
      AND cc.cliente_id      = o.cliente_id
      AND cc.referencia_id   = o.id
      AND cc.tipo            = 'CARGO'
      AND cc.referencia_tipo = 'ORDEN'
      AND cc.revertido_at IS NULL
    WHERE o.organization_id = p_org_id
      AND o.cliente_id      = p_cliente_id
      AND o.estado_cobro IN ('PENDIENTE', 'PARCIAL')
    ORDER BY o.id
      FOR UPDATE OF o;

  -- Lo que debe cada orden en la cuenta: su pendiente, sin pasar del CARGO
  -- (lo que se sumo a la orden despues de entregar nunca llego a la cuenta).
  SELECT COALESCE(SUM(LEAST(ROUND(pendiente_orden(o.id), 2), -cc.monto)), 0) INTO v_deuda
    FROM ordenes_servicio o
    JOIN cuenta_corriente cc
      ON cc.organization_id = o.organization_id
     AND cc.cliente_id      = o.cliente_id
     AND cc.referencia_id   = o.id
     AND cc.tipo            = 'CARGO'
     AND cc.referencia_tipo = 'ORDEN'
     AND cc.revertido_at IS NULL
   WHERE o.organization_id = p_org_id
     AND o.cliente_id      = p_cliente_id
     AND o.estado_cobro IN ('PENDIENTE', 'PARCIAL')
     AND ROUND(pendiente_orden(o.id), 2) > 0;

  -- Lo que todavia se debe en la cuenta se supone de las ordenes: el resto
  -- de su deuda es lo que el saldo demuestra pagado.
  v_disponible := v_deuda - GREATEST(-COALESCE(v_saldo, 0), 0);

  IF v_disponible <= 0 THEN
    RETURN v_saldadas;
  END IF;

  FOR v_orden IN
    SELECT o.id, LEAST(ROUND(pendiente_orden(o.id), 2), -cc.monto) AS pendiente
      FROM ordenes_servicio o
      JOIN cuenta_corriente cc
        ON cc.organization_id = o.organization_id
       AND cc.cliente_id      = o.cliente_id
       AND cc.referencia_id   = o.id
       AND cc.tipo            = 'CARGO'
       AND cc.referencia_tipo = 'ORDEN'
       AND cc.revertido_at IS NULL
     WHERE o.organization_id = p_org_id
       AND o.cliente_id      = p_cliente_id
       AND o.estado_cobro IN ('PENDIENTE', 'PARCIAL')
       AND ROUND(pendiente_orden(o.id), 2) > 0
     ORDER BY cc.created_at, o.id
  LOOP
    EXIT WHEN v_disponible <= 0;
    v_aplicar := LEAST(v_orden.pendiente, v_disponible);

    -- Sin movimiento de saldo: la plata ya esta en la cuenta.
    INSERT INTO cobros_orden (
      orden_id, organization_id, monto, metodo_pago, observaciones, usuario_id
    ) VALUES (
      v_orden.id, p_org_id, v_aplicar, 'CUENTA_CORRIENTE',
      'Saldado con la cuenta corriente del cliente', p_usuario_id
    );

    PERFORM recalcular_estado_cobro(v_orden.id);

    v_disponible := v_disponible - v_aplicar;
    v_saldadas := v_saldadas || jsonb_build_object('ordenId', v_orden.id, 'monto', v_aplicar);
  END LOOP;

  RETURN v_saldadas;
END;
$$ LANGUAGE plpgsql;

REVOKE EXECUTE ON FUNCTION saldar_ordenes_cuenta_corriente(TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION saldar_ordenes_cuenta_corriente(TEXT, TEXT, TEXT) FROM anon;
REVOKE EXECUTE ON FUNCTION saldar_ordenes_cuenta_corriente(TEXT, TEXT, TEXT) FROM authenticated;
GRANT EXECUTE ON FUNCTION saldar_ordenes_cuenta_corriente(TEXT, TEXT, TEXT) TO service_role;

COMMENT ON FUNCTION saldar_ordenes_cuenta_corriente(TEXT, TEXT, TEXT) IS
  'Marca como cobradas (cobros_orden CUENTA_CORRIENTE, sin mover saldo) las ordenes con CARGO '
  'vivo cuya deuda ya cubre el saldo de la cuenta del cliente. Migracion 430.';

-- 3. depositar_cuenta_corriente (238) + saldado de ordenes ------------------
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
  v_saldadas JSONB;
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

  -- 430: el deposito salda las ordenes cuya deuda estaba en la cuenta.
  v_saldadas := saldar_ordenes_cuenta_corriente(p_org_id, p_cliente_id, p_usuario_id);

  RETURN jsonb_build_object(
    'id', v_mov_id,
    'saldoAnterior', v_saldo_actual,
    'saldoNuevo', v_nuevo_saldo,
    'ordenesSaldadas', v_saldadas
  );
END;
$$ LANGUAGE plpgsql;

-- 4. cargar_deuda_cuenta_corriente (268) + saldado si es una orden ----------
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
  v_saldadas JSONB := '[]'::JSONB;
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

  -- 430: con saldo a favor la deuda de la orden queda pagada en el acto.
  IF p_referencia_tipo = 'ORDEN' THEN
    v_saldadas := saldar_ordenes_cuenta_corriente(p_org_id, p_cliente_id, p_usuario_id);
  END IF;

  RETURN jsonb_build_object('id', v_mov_id, 'saldoAnterior', v_saldo_actual, 'saldoNuevo', v_nuevo_saldo, 'ordenesSaldadas', v_saldadas);
END;
$$ LANGUAGE plpgsql;
