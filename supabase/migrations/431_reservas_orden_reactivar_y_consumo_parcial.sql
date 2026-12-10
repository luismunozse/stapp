-- ============================================================================
-- 431: reservas de repuestos de ordenes — reactivar una cancelada vuelve a
--      reservar, y entregar consume solo la reserva PROPIA y descuenta lo que
--      puede en vez de abortar todo
-- ============================================================================
-- Un archivo por vez: node scripts/db-run.mjs supabase/migrations/431_...sql
-- (dry-run por defecto, --apply para confirmar). Sin BEGIN/COMMIT a proposito.
-- Auditoria 2026-12-09, hallazgos 3.1 y 3.6.
--
-- ORDEN DE DESPLIEGUE: aplicar ANTES de deployar el codigo del mismo PR. La
-- ruta PUT /api/ordenes/[id] pasa a llamar a reactivar_orden_cancelada, que
-- crea esta migracion; con el codigo nuevo y sin la migracion, reactivar una
-- orden cancelada responde error (no queda nada a medias).
--
-- PROBLEMA 3.1 (app/api/ordenes/[id]/route.ts, mig. 285)
-- Cancelar una orden llama a liberar_reservas_orden: la reserva de sus
-- repuestos se suelta. Reactivarla (CANCELADO -> RECIBIDO) solo cambiaba el
-- estado: los repuestos seguian cargados pero sin reserva. Al entregarla,
-- consumir_reservas_orden bajaba stock_reservado en LEAST(cantidad,
-- stock_reservado) leyendo el contador GLOBAL del item: se comia la reserva de
-- OTRA orden abierta con el mismo repuesto, que despues podia venderse en el
-- POS. liberar_reservas_orden tenia el mismo defecto (cancelar dos veces una
-- orden reactivada soltaba reservas ajenas).
--
-- PROBLEMA 3.6 (mig. 285, linea 50)
-- consumir_reservas_orden era todo-o-nada: si UN repuesto no tenia stock
-- (CHECK stock >= 0 de inventario o stock_posterior >= 0 de
-- movimientos_inventario), la excepcion abortaba la funcion entera. Como la
-- ruta /entregar ya habia dejado la orden ENTREGADO (y no cancela la entrega
-- por un problema de inventario), la orden quedaba entregada SIN descontar
-- ninguno de sus repuestos, tampoco los que si tenian stock.
--
-- CAMBIO
-- 1. reserva_orden_pendiente(orden): cuanto tiene reservado HOY una orden por
--    item, neteando RESERVA contra LIBERACION_RESERVA en movimientos_inventario
--    referenciados a ella. Es el mismo libro que ya usan las cotizaciones
--    (reserva_cotizacion_pendiente, mig. 315). Todas las funciones que mueven
--    la reserva de una orden asientan ahi desde la 108 (add_repuesto_inventario,
--    update_repuesto_cantidad, remove_repuesto_inventario,
--    liberar_reservas_orden). Antes de la 108 las ordenes no reservaban, asi
--    que para ellas el neto 0 es correcto.
-- 2. reactivar_orden_cancelada(orden, estado_nuevo, user): bloquea la orden,
--    exige que siga CANCELADO, y vuelve a reservar lo que a cada item le falta
--    para cubrir sus repuestos (cantidad cargada - reserva viva). Si algun item
--    no tiene disponible (stock - stock_reservado) devuelve error con la lista
--    y NO toca nada. Si alcanza, reserva (global + detalle por deposito, con su
--    asiento RESERVA) y cambia el estado en la misma transaccion: dos
--    reactivaciones simultaneas no pueden reservar dos veces.
-- 3. liberar_reservas_orden: solo actua si la orden esta CANCELADO (asi una
--    liberacion tardia no le saca la reserva a una orden ya reactivada) y
--    libera la reserva viva de la orden, no LEAST(cantidad, stock_reservado).
--    Queda idempotente: una segunda llamada no libera nada.
-- 4. consumir_reservas_orden:
--    a. baja stock_reservado solo hasta la reserva viva de la orden;
--    b. cada repuesto se descuenta en su propio sub-bloque: si uno no tiene
--       stock (o falla por otra razon) se saltea y se informa en
--       `itemsPendientes`, y el resto se descuenta igual. Un repuesto salteado
--       no deja movimiento SALIDA, asi que reparar_consumos_fallidos (285) lo
--       sigue detectando.
--    Se eligio descontar lo que se puede (y no fallar en bloque) porque la
--    ruta /entregar ya decidio que un problema de inventario NO cancela la
--    entrega: el estado ENTREGADO se escribe antes de consumir y el equipo ya
--    se le dio al cliente. Fallar atomicamente solo repetiria el bug (orden
--    entregada, nada descontado). La ruta ahora arma la advertencia con los
--    repuestos que quedaron sin descontar.
--
-- INVARIANTE inventario.stock = suma de inventario_depositos.stock: el
-- descuento sigue pasando por descontar_stock_deposito (drain) y la reserva por
-- reservar_stock_deposito / liberar_reserva_deposito, igual que antes. Ahora
-- ademas un repuesto sin stock global suficiente se saltea, en vez de forzar el
-- descuento del detalle.
--
-- Firmas de consumir_reservas_orden y liberar_reservas_orden sin cambios
-- (CREATE OR REPLACE conserva los permisos de la 429). Las dos funciones nuevas
-- quedan solo para service_role.
--
-- Rollback: supabase/migrations/rollback/431_rollback.sql
-- ----------------------------------------------------------------------------

-- ============================================================
-- 1. reserva_orden_pendiente — libro mayor de la reserva de una orden
-- ============================================================
CREATE OR REPLACE FUNCTION public.reserva_orden_pendiente(p_orden_id TEXT)
RETURNS TABLE (inventario_id TEXT, cantidad INTEGER) AS $$
  SELECT
    mi.inventario_id,
    SUM(CASE WHEN mi.tipo = 'RESERVA' THEN mi.cantidad ELSE -mi.cantidad END)::INTEGER
  FROM movimientos_inventario mi
  WHERE mi.referencia_id   = p_orden_id
    AND mi.referencia_tipo = 'orden_servicio'
    AND mi.tipo IN ('RESERVA', 'LIBERACION_RESERVA')
  GROUP BY mi.inventario_id
  HAVING SUM(CASE WHEN mi.tipo = 'RESERVA' THEN mi.cantidad ELSE -mi.cantidad END) > 0;
$$ LANGUAGE sql STABLE;

COMMENT ON FUNCTION public.reserva_orden_pendiente(TEXT) IS
  'Reserva viva de una orden de servicio por item, neteando RESERVA contra LIBERACION_RESERVA en movimientos_inventario. v431.';

REVOKE EXECUTE ON FUNCTION public.reserva_orden_pendiente(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserva_orden_pendiente(TEXT) TO service_role;

-- ============================================================
-- 2. reactivar_orden_cancelada — vuelve a reservar y cambia el estado
-- ============================================================
CREATE OR REPLACE FUNCTION public.reactivar_orden_cancelada(
  p_orden_id      TEXT,
  p_estado_nuevo  TEXT,
  p_user_id       TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
AS $function$
DECLARE
  v_estado            ordenes_servicio.estado%TYPE;
  v_estado_nuevo      ordenes_servicio.estado%TYPE;
  v_org_id            TEXT;
  v_suc_id            TEXT;
  v_item              RECORD;
  v_faltantes         JSONB := '[]'::jsonb;
  v_detalle           TEXT[] := ARRAY[]::TEXT[];
  v_count             INTEGER := 0;
  v_deposito_efectivo TEXT;
BEGIN
  IF p_estado_nuevo IS NULL OR p_estado_nuevo = 'CANCELADO' THEN
    RETURN jsonb_build_object(
      'error', 'Estado de reactivación inválido',
      'code', 'ESTADO_INVALIDO'
    );
  END IF;
  v_estado_nuevo := p_estado_nuevo;

  -- Bloquea la orden: serializa con otra reactivación, con la cancelación
  -- (liberar_reservas_orden también la bloquea) y con la entrega.
  SELECT estado, organization_id, sucursal_id
  INTO v_estado, v_org_id, v_suc_id
  FROM ordenes_servicio
  WHERE id = p_orden_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'Orden no encontrada', 'code', 'ORDEN_NO_ENCONTRADA');
  END IF;

  IF v_estado::TEXT <> 'CANCELADO' THEN
    RETURN jsonb_build_object(
      'error', 'La orden ya no está cancelada: cambió de estado mientras se la reactivaba. Recargá para ver su estado actual.',
      'code', 'ORDEN_NO_CANCELADA'
    );
  END IF;

  -- Pre-lock de los items en orden de id, para no cruzarse en deadlock con
  -- otra transacción que toque los mismos items.
  PERFORM 1
  FROM inventario i
  WHERE i.id IN (
    SELECT ro.inventario_id FROM repuestos_orden ro
    WHERE ro.orden_id = p_orden_id AND ro.inventario_id IS NOT NULL
  )
  ORDER BY i.id
  FOR UPDATE;

  -- Pasada 1: validar TODO antes de reservar nada.
  FOR v_item IN
    WITH pedidos AS (
      SELECT ro.inventario_id,
             SUM(ro.cantidad)::INTEGER AS cantidad,
             MIN(ro.deposito_id)       AS deposito_id
      FROM repuestos_orden ro
      WHERE ro.orden_id = p_orden_id AND ro.inventario_id IS NOT NULL
      GROUP BY ro.inventario_id
    )
    SELECT p.inventario_id,
           GREATEST(p.cantidad - COALESCE(r.cantidad, 0), 0) AS a_reservar,
           i.nombre, i.codigo, i.stock, i.stock_reservado
    FROM pedidos p
    JOIN inventario i ON i.id = p.inventario_id
    LEFT JOIN reserva_orden_pendiente(p_orden_id) r ON r.inventario_id = p.inventario_id
    ORDER BY p.inventario_id
  LOOP
    IF v_item.a_reservar > (v_item.stock - v_item.stock_reservado) THEN
      v_faltantes := v_faltantes || jsonb_build_object(
        'inventarioId', v_item.inventario_id,
        'nombre', v_item.nombre,
        'codigo', v_item.codigo,
        'necesario', v_item.a_reservar,
        'disponible', GREATEST(v_item.stock - v_item.stock_reservado, 0)
      );
      v_detalle := v_detalle || format('%s (hacen falta %s, hay %s disponibles)',
        v_item.nombre, v_item.a_reservar, GREATEST(v_item.stock - v_item.stock_reservado, 0));
    END IF;
  END LOOP;

  IF jsonb_array_length(v_faltantes) > 0 THEN
    RETURN jsonb_build_object(
      'error', 'No hay stock para volver a reservar los repuestos de la orden: '
               || array_to_string(v_detalle, ', ')
               || '. Ajustá el inventario o quitá esos repuestos antes de reactivarla.',
      'code', 'STOCK_INSUFICIENTE',
      'faltantes', v_faltantes
    );
  END IF;

  -- Pasada 2: reservar lo que falta, con el mismo asiento que add_repuesto_inventario.
  FOR v_item IN
    WITH pedidos AS (
      SELECT ro.inventario_id,
             SUM(ro.cantidad)::INTEGER AS cantidad,
             MIN(ro.deposito_id)       AS deposito_id
      FROM repuestos_orden ro
      WHERE ro.orden_id = p_orden_id AND ro.inventario_id IS NOT NULL
      GROUP BY ro.inventario_id
    )
    SELECT p.inventario_id, p.deposito_id,
           GREATEST(p.cantidad - COALESCE(r.cantidad, 0), 0) AS a_reservar,
           i.stock
    FROM pedidos p
    JOIN inventario i ON i.id = p.inventario_id
    LEFT JOIN reserva_orden_pendiente(p_orden_id) r ON r.inventario_id = p.inventario_id
    ORDER BY p.inventario_id
  LOOP
    CONTINUE WHEN v_item.a_reservar <= 0;

    UPDATE inventario
    SET stock_reservado = stock_reservado + v_item.a_reservar
    WHERE id = v_item.inventario_id;

    v_deposito_efectivo := reservar_stock_deposito(
      v_item.inventario_id, v_org_id,
      COALESCE(v_item.deposito_id, get_deposito_de_sucursal(v_suc_id)),
      v_item.a_reservar, false);

    INSERT INTO movimientos_inventario (
      inventario_id, tipo, cantidad, stock_anterior, stock_posterior,
      referencia_id, referencia_tipo, usuario_id, organization_id,
      observaciones, deposito_id
    ) VALUES (
      v_item.inventario_id, 'RESERVA', v_item.a_reservar, v_item.stock, v_item.stock,
      p_orden_id, 'orden_servicio', p_user_id, v_org_id,
      'Reserva rehecha al reactivar orden cancelada',
      v_deposito_efectivo
    );

    v_count := v_count + 1;
  END LOOP;

  UPDATE ordenes_servicio
  SET estado = v_estado_nuevo
  WHERE id = p_orden_id;

  RETURN jsonb_build_object('success', true, 'itemsReservados', v_count);
END;
$function$;

COMMENT ON FUNCTION public.reactivar_orden_cancelada(TEXT, TEXT, TEXT) IS
  'Reactiva una orden CANCELADO: vuelve a reservar el stock de sus repuestos (todo o nada) y cambia el estado en la misma transacción. v431.';

REVOKE EXECUTE ON FUNCTION public.reactivar_orden_cancelada(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reactivar_orden_cancelada(TEXT, TEXT, TEXT) TO service_role;

-- ============================================================
-- 3. liberar_reservas_orden — solo la reserva propia, solo si sigue cancelada
--    Base: mig 222 (linea 569).
-- ============================================================
CREATE OR REPLACE FUNCTION public.liberar_reservas_orden(
  p_orden_id text, p_user_id text, p_deposito_id text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
AS $function$
DECLARE
  v_res               RECORD;
  v_stock             INTEGER;
  v_stock_reservado   INTEGER;
  v_org_id            TEXT;
  v_estado            TEXT;
  v_count             INTEGER := 0;
  v_cantidad_liberar  INTEGER;
  v_deposito_efectivo TEXT;
  v_suc_id            TEXT;
  v_dep_objetivo      TEXT;
BEGIN
  SELECT organization_id, sucursal_id, estado::TEXT
  INTO v_org_id, v_suc_id, v_estado
  FROM ordenes_servicio WHERE id = p_orden_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Orden no encontrada';
  END IF;

  -- 431: si la orden ya se reactivó, su reserva vuelve a estar en uso.
  IF v_estado <> 'CANCELADO' THEN
    RETURN jsonb_build_object('success', true, 'itemsLiberados', 0, 'omitido', 'ORDEN_NO_CANCELADA');
  END IF;

  -- 431: se libera la reserva viva de ESTA orden (libro de movimientos), no
  -- LEAST(cantidad, stock_reservado), que podía soltar reservas ajenas.
  FOR v_res IN
    SELECT r.inventario_id, r.cantidad,
           (SELECT MIN(ro.deposito_id) FROM repuestos_orden ro
             WHERE ro.orden_id = p_orden_id AND ro.inventario_id = r.inventario_id) AS deposito_id
    FROM reserva_orden_pendiente(p_orden_id) r
    ORDER BY r.inventario_id
  LOOP
    SELECT stock, stock_reservado INTO v_stock, v_stock_reservado
    FROM inventario
    WHERE id = v_res.inventario_id
    FOR UPDATE;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    v_cantidad_liberar := LEAST(v_res.cantidad, v_stock_reservado);

    IF v_cantidad_liberar > 0 THEN
      -- Liberar del depósito donde se reservó (persistido); fallback al
      -- principal de la sucursal para reservas legacy sin deposito_id.
      v_dep_objetivo := COALESCE(p_deposito_id, v_res.deposito_id, get_deposito_de_sucursal(v_suc_id));

      UPDATE inventario
      SET stock_reservado = stock_reservado - v_cantidad_liberar
      WHERE id = v_res.inventario_id;

      v_deposito_efectivo := liberar_reserva_deposito(
        v_res.inventario_id, v_org_id, v_dep_objetivo, v_cantidad_liberar);

      INSERT INTO movimientos_inventario (
        inventario_id, tipo, cantidad, stock_anterior, stock_posterior,
        referencia_id, referencia_tipo, usuario_id, organization_id,
        observaciones, deposito_id
      ) VALUES (
        v_res.inventario_id, 'LIBERACION_RESERVA', v_cantidad_liberar,
        v_stock, v_stock,
        p_orden_id, 'orden_servicio', p_user_id, v_org_id,
        'Reserva liberada por cancelación de orden',
        v_deposito_efectivo
      );

      v_count := v_count + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('success', true, 'itemsLiberados', v_count);
END;
$function$;

-- ============================================================
-- 4. consumir_reservas_orden — reserva propia y descuento por repuesto
--    Base: mig 285 (linea 50).
-- ============================================================
CREATE OR REPLACE FUNCTION public.consumir_reservas_orden(
  p_orden_id text, p_user_id text, p_deposito_id text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
AS $function$
DECLARE
  v_rep               RECORD;
  v_stock             INTEGER;
  v_stock_reservado   INTEGER;
  v_org_id            TEXT;
  v_count             INTEGER := 0;
  v_cantidad_reservada INTEGER;
  v_reserva_propia    INTEGER;
  v_reservas          JSONB;
  v_pendientes        JSONB := '[]'::jsonb;
  v_deposito_efectivo TEXT;
  v_suc_id            TEXT;
  v_dep_objetivo      TEXT;
BEGIN
  SELECT organization_id, sucursal_id INTO v_org_id, v_suc_id
  FROM ordenes_servicio WHERE id = p_orden_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Orden no encontrada';
  END IF;

  -- 431: cuánto reservó ESTA orden por item. Una orden reactivada antes de la
  -- 431 (o un repuesto cuya reserva ya no existe) tiene 0 acá, y entonces no
  -- se toca la reserva de otras órdenes.
  SELECT COALESCE(jsonb_object_agg(r.inventario_id, r.cantidad), '{}'::jsonb)
  INTO v_reservas
  FROM reserva_orden_pendiente(p_orden_id) r;

  FOR v_rep IN
    SELECT ro.id, ro.inventario_id, ro.cantidad, ro.deposito_id, i.nombre
    FROM repuestos_orden ro
    LEFT JOIN inventario i ON i.id = ro.inventario_id
    WHERE ro.orden_id = p_orden_id
      AND ro.inventario_id IS NOT NULL
    ORDER BY ro.inventario_id, ro.id
  LOOP
    -- 431: cada repuesto en su propio sub-bloque (savepoint). Si uno falla se
    -- deshace solo ese y se sigue con el resto.
    BEGIN
      SELECT stock, stock_reservado INTO v_stock, v_stock_reservado
      FROM inventario
      WHERE id = v_rep.inventario_id
      FOR UPDATE;

      IF NOT FOUND THEN
        CONTINUE;
      END IF;

      IF v_stock < v_rep.cantidad THEN
        v_pendientes := v_pendientes || jsonb_build_object(
          'repuestoId', v_rep.id,
          'inventarioId', v_rep.inventario_id,
          'nombre', v_rep.nombre,
          'cantidad', v_rep.cantidad,
          'stock', v_stock,
          'motivo', 'STOCK_INSUFICIENTE'
        );
        CONTINUE;
      END IF;

      v_reserva_propia := COALESCE((v_reservas ->> v_rep.inventario_id)::INTEGER, 0);
      v_cantidad_reservada := GREATEST(LEAST(v_rep.cantidad, v_reserva_propia, v_stock_reservado), 0);

      -- Depósito: el que se usó al reservar (persistido); explícito si se pasa;
      -- fallback al principal de la sucursal para reservas legacy sin deposito_id.
      v_dep_objetivo := COALESCE(p_deposito_id, v_rep.deposito_id, get_deposito_de_sucursal(v_suc_id));

      UPDATE inventario
      SET stock = stock - v_rep.cantidad,
          stock_reservado = stock_reservado - v_cantidad_reservada
      WHERE id = v_rep.inventario_id;

      -- strict = false: el depósito registrado puede no ser donde quedó el
      -- stock (ver mig. 285). El stock global ya se validó arriba.
      v_deposito_efectivo := descontar_stock_deposito(
        v_rep.inventario_id, v_org_id, v_dep_objetivo, v_rep.cantidad, false);

      IF v_cantidad_reservada > 0 THEN
        PERFORM liberar_reserva_deposito(
          v_rep.inventario_id, v_org_id, v_deposito_efectivo, v_cantidad_reservada);
      END IF;

      INSERT INTO movimientos_inventario (
        inventario_id, tipo, cantidad, stock_anterior, stock_posterior,
        referencia_id, referencia_tipo, usuario_id, organization_id,
        observaciones, deposito_id
      ) VALUES (
        v_rep.inventario_id, 'SALIDA', v_rep.cantidad,
        v_stock, v_stock - v_rep.cantidad,
        p_orden_id, 'orden_servicio', p_user_id, v_org_id,
        'Consumo de repuesto al entregar orden',
        v_deposito_efectivo
      );

      -- Recién acá, con todo escrito: si algo de arriba falla, el sub-bloque
      -- se deshace y estas variables no se tocan.
      v_reservas := jsonb_set(
        v_reservas, ARRAY[v_rep.inventario_id],
        to_jsonb(v_reserva_propia - v_cantidad_reservada), true);
      v_count := v_count + 1;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'consumir_reservas_orden: no se pudo descontar el repuesto % (orden %): %',
        v_rep.id, p_orden_id, SQLERRM;
      v_pendientes := v_pendientes || jsonb_build_object(
        'repuestoId', v_rep.id,
        'inventarioId', v_rep.inventario_id,
        'nombre', v_rep.nombre,
        'cantidad', v_rep.cantidad,
        'motivo', 'ERROR',
        'detalle', SQLERRM
      );
    END;
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'itemsConsumidos', v_count,
    'itemsPendientes', v_pendientes
  );
END;
$function$;

COMMENT ON FUNCTION public.consumir_reservas_orden(text, text, text) IS
  'Consume las reservas de repuestos al entregar una orden: descuenta cada repuesto por separado (drain por depósito), baja solo la reserva propia de la orden y devuelve en itemsPendientes los que no se pudieron descontar. v431.';
