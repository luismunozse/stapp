-- ============================================================================
-- 432: el pago de un fiado no crea saldo a favor, y una venta con el remito
--      anulado puede tener otro
-- ============================================================================
-- Un archivo por vez: node scripts/db-run.mjs supabase/migrations/432_...sql
-- (dry-run por defecto, --apply para confirmar). Sin BEGIN/COMMIT a proposito:
-- el runner envuelve el archivo en una transaccion.
-- Auditoria 2026-12-09: seccion 8 (§6.2 de la del 2026-11-10) y seccion 4
-- "Facturacion" (venta con remito anulado no puede tener otro).
-- Rollback: rollback/432_rollback.sql.
--
-- ORDEN DE DESPLIEGUE: aplicar ANTES de mergear el codigo. El codigo nuevo
-- (generar remito, candidatos, detalle de venta) ignora los remitos ANULADA y
-- acepta el embed como objeto o como lista. Sin la migracion no rompe nada:
-- una venta con el remito anulado aparece como candidata y muestra "Generar
-- remito", pero el UNIQUE viejo frena el alta y la API responde 400 "Ya existe
-- un remito para esta venta" (como hoy). La parte 1 no depende del codigo.
--
-- ============================================================================
-- PARTE 1: pagar_fiado_cuenta_corriente con tope
-- ============================================================================
-- PROBLEMA
-- pagar_fiado_cuenta_corriente (ultima definicion: 268) suma al saldo del
-- cliente todo lo que recibe, sin mirar si habia deuda. La llaman, con el total
-- cobrado por fuera de la cuenta corriente:
--   - registrar_pagos_venta_atomica (331) en cada cobro de una venta con
--     cliente;
--   - registrar_cobros_orden_atomica (394) en cada cobro de una orden
--     ENTREGADO / ENTREGADO_SIN_REPARACION con cliente. Por ahi entran tambien
--     el pago desde el remito de una orden (/api/pagos, 417) y los pagos
--     informados confirmados (419);
--   - los fallbacks JS de app/api/ventas/[id]/pagos y app/api/ordenes/[id]/cobros.
-- Su trabajo es cancelar el CARGO que se hizo al dejar saldo pendiente (crear
-- la venta, entregar la orden, reparacion express). Cuando ese CARGO no existe
-- o ya se cancelo, el PAGO queda como saldo a favor que nadie cargo:
--   - la orden se entrego con el cargo fallido (entregar no aborta si falla),
--     o el cargo se revirtio con revertir_cargos_orden (319);
--   - se borro un cobro de una orden entregada (el PAGO no se deshace) y se
--     volvio a cobrar: el segundo PAGO no cancela nada;
--   - cualquier diferencia entre el pendiente de la orden/venta y su CARGO.
-- Despues ese saldo se puede gastar como "saldo a favor" (USO) en otra compra.
--
-- REGLA
-- El PAGO se limita a la deuda de fiado viva de ESA referencia y ese cliente:
--   deuda = -(CARGO no revertidos + PAGO + AJUSTE) de (cliente, referencia)
-- El cobro en si no cambia (ya esta limitado por el pendiente de la orden o
-- la venta): lo que no tenia deuda que cancelar ya cuenta como cobrado en la
-- orden/venta y no se acredita en la cuenta corriente. Sin deuda no se
-- inserta movimiento. La respuesta suma 'aplicado' y 'excedente'.
--   - Se dejan afuera USO (saldo a favor gastado en esa venta/orden: no es
--     fiado) y DEVOLUCION (reembolsos a cuenta corriente y reversas de cargos;
--     la reversa ya se descuenta al excluir el CARGO revertido). La devolucion
--     que "descuenta saldo pendiente" de una venta (330) tampoco cuenta: el
--     tope queda mas alto que la deuda real, pero el pendiente de la venta ya
--     resta esa devolucion, asi que el cobro no puede pasarse.
--   - Sin referencia (no hay llamadores asi) el tope es la deuda total del
--     cliente.
--   - Lee la cuenta con el cliente bloqueado (FOR UPDATE), igual que el resto
--     de los escritores de cuenta_corriente: no hay carrera entre dos cobros.
--
-- QUE NO CAMBIA
-- El saldo a favor legitimo: depositar_cuenta_corriente (DEPOSITO, solo ADMIN
-- desde /api/clientes/[id]/cuenta-corriente) y los reembolsos de devoluciones
-- y notas de credito (devolver_cuenta_corriente). Ninguno pasa por
-- pagar_fiado. Misma firma, mismo tipo de retorno, mismos permisos.
--
-- DIAGNOSTICO (solo lectura) del saldo fantasma que ya existe: referencias con
-- mas PAGO que deuda. No se corrige aca: cada caso necesita una revision.
--
--   SELECT organization_id, cliente_id, referencia_tipo, referencia_id,
--          SUM(monto) FILTER (WHERE tipo = 'PAGO') AS pagos,
--          -SUM(monto) FILTER (WHERE tipo = 'CARGO' AND revertido_at IS NULL) AS cargos,
--          SUM(monto) FILTER (WHERE tipo IN ('CARGO','PAGO','AJUSTE')
--                               AND (tipo <> 'CARGO' OR revertido_at IS NULL)) AS sobrante
--     FROM cuenta_corriente
--    WHERE referencia_tipo IN ('VENTA', 'ORDEN')
--    GROUP BY 1, 2, 3, 4
--   HAVING SUM(monto) FILTER (WHERE tipo IN ('CARGO','PAGO','AJUSTE')
--                               AND (tipo <> 'CARGO' OR revertido_at IS NULL)) > 0.009
--      AND COUNT(*) FILTER (WHERE tipo = 'PAGO') > 0;
--
-- ============================================================================
-- PARTE 2: un remito vigente por venta (no uno para siempre)
-- ============================================================================
-- PROBLEMA
-- facturas.venta_id es UNIQUE desde la 292. Un remito ANULADA sigue ocupando
-- el lugar: la venta no puede generar otro (el boton desaparece y la API
-- responde "Ya existe un remito para esta venta"). La 418 resolvio lo mismo
-- para ordenes y dejo ventas afuera.
--
-- CAMBIO
-- El UNIQUE pasa a ser parcial: un solo remito NO anulado por venta. Los
-- anulados quedan como historial. Mismo criterio y estado que la 418
-- (facturas.estado_pago = 'ANULADA' es lo que pone anular_factura_atomica).
--
-- SEGURIDAD EN PROD
-- - El indice nuevo se crea ANTES de soltar el UNIQUE viejo. Excluye los
--   ANULADA, asi que no falla aunque haya varios remitos anulados de la misma
--   venta. Solo fallaria con dos remitos vigentes de una venta, que el UNIQUE
--   actual impide; igual se chequea antes y se aborta con el detalle.
-- - El UNIQUE viejo se busca por definicion en pg_constraint (no por nombre):
--   se suelta el que sea UNIQUE exactamente sobre (venta_id).
-- - Se agrega un indice comun sobre venta_id para las busquedas y el
--   ON DELETE CASCADE de la FK (el UNIQUE lo daba).
--
-- EFECTO EN POSTGREST
-- Sin el UNIQUE, el embed `facturas (...)` desde ventas vuelve como lista. El
-- codigo que lo lee ya normaliza objeto/lista (toArray, remitoActivo, lista en
-- lib/ventas/bloqueos.ts) y este PR filtra los ANULADA en generar, candidatos
-- y el detalle de la venta. Los controles en SQL (editar_venta 372, trigger de
-- anulacion 371) ya usan EXISTS ... estado_pago <> 'ANULADA'.
--
-- VERIFICACION POSTERIOR:
--   SELECT conname FROM pg_constraint
--    WHERE conrelid = 'public.facturas'::regclass AND contype = 'u'
--      AND pg_get_constraintdef(oid) = 'UNIQUE (venta_id)';          -- 0 filas
--   SELECT indexname FROM pg_indexes
--    WHERE indexname IN ('facturas_venta_id_activa_uniq', 'facturas_venta_id_idx'); -- 2 filas
--   SELECT pg_get_functiondef('public.pagar_fiado_cuenta_corriente(text,text,numeric,text,text,text,text,text)'::regprocedure)
--     LIKE '%v_aplicado%';                                              -- true
-- ----------------------------------------------------------------------------

-- ============================================================
-- Parte 1: pagar_fiado_cuenta_corriente — base: 268
-- ============================================================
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
  v_deuda DECIMAL;
  v_monto DECIMAL;
  v_aplicado DECIMAL;
BEGIN
  SELECT saldo_cuenta INTO v_saldo_actual
  FROM clientes
  WHERE id = p_cliente_id AND organization_id = p_org_id
  FOR UPDATE;

  IF v_saldo_actual IS NULL THEN
    RAISE EXCEPTION 'Cliente no encontrado';
  END IF;

  -- 432: tope = deuda de fiado viva de esta referencia para este cliente.
  IF p_referencia_tipo IS NOT NULL AND p_referencia_id IS NOT NULL THEN
    SELECT GREATEST(-COALESCE(SUM(cc.monto), 0), 0) INTO v_deuda
    FROM cuenta_corriente cc
    WHERE cc.organization_id = p_org_id
      AND cc.cliente_id = p_cliente_id
      AND cc.referencia_tipo = p_referencia_tipo
      AND cc.referencia_id = p_referencia_id
      AND (
        (cc.tipo = 'CARGO' AND cc.revertido_at IS NULL)
        OR cc.tipo IN ('PAGO', 'AJUSTE')
      );
  ELSE
    v_deuda := GREATEST(-COALESCE(v_saldo_actual, 0), 0);
  END IF;

  v_monto := GREATEST(COALESCE(p_monto, 0), 0);
  v_aplicado := LEAST(v_monto, v_deuda);

  -- Nada que cancelar: no hay movimiento (antes quedaba como saldo a favor).
  IF v_aplicado <= 0 THEN
    RETURN jsonb_build_object(
      'id', NULL,
      'saldoAnterior', v_saldo_actual,
      'saldoNuevo', v_saldo_actual,
      'aplicado', 0,
      'excedente', v_monto
    );
  END IF;

  v_nuevo_saldo := COALESCE(v_saldo_actual, 0) + v_aplicado;

  INSERT INTO cuenta_corriente (
    organization_id, cliente_id, tipo, monto, saldo_posterior,
    referencia_tipo, referencia_id, usuario_id, observaciones,
    sucursal_id
  ) VALUES (
    p_org_id, p_cliente_id, 'PAGO', v_aplicado, v_nuevo_saldo,
    p_referencia_tipo, p_referencia_id, p_usuario_id,
    COALESCE(p_observaciones, 'Pago de fiado'),
    p_sucursal_id
  ) RETURNING id INTO v_mov_id;

  UPDATE clientes SET saldo_cuenta = v_nuevo_saldo WHERE id = p_cliente_id;

  RETURN jsonb_build_object(
    'id', v_mov_id,
    'saldoAnterior', v_saldo_actual,
    'saldoNuevo', v_nuevo_saldo,
    'aplicado', v_aplicado,
    'excedente', v_monto - v_aplicado
  );
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION pagar_fiado_cuenta_corriente(TEXT, TEXT, DECIMAL, TEXT, TEXT, TEXT, TEXT, TEXT) IS
  'Cancela fiado (PAGO) de una venta u orden. Desde la 432 acredita como mucho '
  'la deuda viva de esa referencia (CARGO no revertidos + PAGO + AJUSTE): un '
  'cobro sin deuda que cancelar no crea saldo a favor. El saldo a favor se '
  'carga solo con depositar_cuenta_corriente.';

-- ============================================================
-- Parte 2: facturas.venta_id — un remito vigente por venta
-- ============================================================

-- Precondicion: ninguna venta con dos remitos vigentes (el UNIQUE actual lo
-- garantiza). Si los hubiera, el indice fallaria: se aborta con el detalle.
DO $$
DECLARE
  v_detalle TEXT;
BEGIN
  SELECT string_agg(format('venta=%s remitos=%s', venta_id, ids), E'\n' ORDER BY venta_id)
    INTO v_detalle
    FROM (
      SELECT venta_id, string_agg(id::text, ',' ORDER BY id::text) AS ids
        FROM facturas
       WHERE venta_id IS NOT NULL AND estado_pago::text <> 'ANULADA'
       GROUP BY venta_id
      HAVING COUNT(*) > 1
    ) d;

  IF v_detalle IS NOT NULL THEN
    RAISE EXCEPTION E'432: hay ventas con mas de un remito vigente; anular los sobrantes antes de reintentar:\n%', v_detalle;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS facturas_venta_id_activa_uniq
  ON facturas (venta_id)
  WHERE venta_id IS NOT NULL AND estado_pago <> 'ANULADA';

-- Soltar el UNIQUE de la 292 (nombre por defecto facturas_venta_id_key, pero
-- se busca por definicion para no depender del nombre).
DO $$
DECLARE
  v_conname TEXT;
BEGIN
  FOR v_conname IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'public.facturas'::regclass
       AND contype = 'u'
       AND pg_get_constraintdef(oid) = 'UNIQUE (venta_id)'
  LOOP
    EXECUTE format('ALTER TABLE public.facturas DROP CONSTRAINT %I', v_conname);
  END LOOP;
END $$;

-- Las busquedas por venta_id (y el CASCADE de la FK) siguen teniendo indice.
CREATE INDEX IF NOT EXISTS facturas_venta_id_idx ON facturas (venta_id);

NOTIFY pgrst, 'reload schema';
