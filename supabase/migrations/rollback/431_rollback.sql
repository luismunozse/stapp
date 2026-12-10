-- Rollback de la 431: consumir_reservas_orden vuelve a la 285 y
-- liberar_reservas_orden a la 222 (cuerpos copiados tal cual); se borran
-- reactivar_orden_cancelada y reserva_orden_pendiente.
--
-- ANTES de aplicarlo, volver a deployar el codigo anterior al PR: la ruta PUT
-- /api/ordenes/[id] nueva llama a reactivar_orden_cancelada y, sin la funcion,
-- reactivar una orden cancelada responderia error.
--
-- Las reservas que la 431 haya rehecho al reactivar ordenes quedan como estan
-- (son reservas reales, con su asiento RESERVA): con el cuerpo viejo se
-- consumen al entregar como cualquier otra.

DROP FUNCTION IF EXISTS public.reactivar_orden_cancelada(TEXT, TEXT, TEXT);

-- liberar_reservas_orden: cuerpo de la 222 (linea 569).
CREATE OR REPLACE FUNCTION public.liberar_reservas_orden(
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
  v_cantidad_liberar  INTEGER;
  v_deposito_efectivo TEXT;
  v_suc_id            TEXT;
  v_dep_objetivo      TEXT;
BEGIN
  SELECT organization_id, sucursal_id INTO v_org_id, v_suc_id
  FROM ordenes_servicio WHERE id = p_orden_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Orden no encontrada';
  END IF;

  FOR v_rep IN
    SELECT ro.inventario_id, ro.cantidad, ro.deposito_id
    FROM repuestos_orden ro
    WHERE ro.orden_id = p_orden_id
      AND ro.inventario_id IS NOT NULL
  LOOP
    SELECT stock, stock_reservado INTO v_stock, v_stock_reservado
    FROM inventario
    WHERE id = v_rep.inventario_id
    FOR UPDATE;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    v_cantidad_liberar := LEAST(v_rep.cantidad, v_stock_reservado);

    IF v_cantidad_liberar > 0 THEN
      -- Liberar del depósito donde realmente se reservó (persistido); fallback
      -- al principal de la sucursal para reservas legacy sin deposito_id.
      v_dep_objetivo := COALESCE(p_deposito_id, v_rep.deposito_id, get_deposito_de_sucursal(v_suc_id));

      UPDATE inventario
      SET stock_reservado = stock_reservado - v_cantidad_liberar
      WHERE id = v_rep.inventario_id;

      v_deposito_efectivo := liberar_reserva_deposito(
        v_rep.inventario_id, v_org_id, v_dep_objetivo, v_cantidad_liberar);

      INSERT INTO movimientos_inventario (
        inventario_id, tipo, cantidad, stock_anterior, stock_posterior,
        referencia_id, referencia_tipo, usuario_id, organization_id,
        observaciones, deposito_id
      ) VALUES (
        v_rep.inventario_id, 'LIBERACION_RESERVA', v_cantidad_liberar,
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

-- consumir_reservas_orden: cuerpo de la 285 (linea 50).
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
  v_deposito_efectivo TEXT;
  v_suc_id            TEXT;
  v_dep_objetivo      TEXT;
BEGIN
  SELECT organization_id, sucursal_id INTO v_org_id, v_suc_id
  FROM ordenes_servicio WHERE id = p_orden_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Orden no encontrada';
  END IF;

  FOR v_rep IN
    SELECT ro.inventario_id, ro.cantidad, ro.deposito_id
    FROM repuestos_orden ro
    WHERE ro.orden_id = p_orden_id
      AND ro.inventario_id IS NOT NULL
  LOOP
    SELECT stock, stock_reservado INTO v_stock, v_stock_reservado
    FROM inventario
    WHERE id = v_rep.inventario_id
    FOR UPDATE;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    v_cantidad_reservada := LEAST(v_rep.cantidad, v_stock_reservado);

    -- Deposito: el que se uso al reservar (persistido); explicito si se pasa;
    -- fallback al principal de la sucursal para reservas legacy sin deposito_id.
    v_dep_objetivo := COALESCE(p_deposito_id, v_rep.deposito_id, get_deposito_de_sucursal(v_suc_id));

    UPDATE inventario
    SET stock = stock - v_rep.cantidad,
        stock_reservado = stock_reservado - v_cantidad_reservada
    WHERE id = v_rep.inventario_id;

    -- strict = false: el deposito registrado puede no ser donde quedo el stock
    -- (ver cabecera). En modo drain descuenta de donde haya, target primero, y
    -- absorbe el faltante en el target con WARNING en vez de abortar la entrega.
    v_deposito_efectivo := descontar_stock_deposito(
      v_rep.inventario_id, v_org_id, v_dep_objetivo, v_rep.cantidad, false);
    PERFORM liberar_reserva_deposito(
      v_rep.inventario_id, v_org_id, v_deposito_efectivo, v_cantidad_reservada);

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

    v_count := v_count + 1;
  END LOOP;

  RETURN jsonb_build_object('success', true, 'itemsConsumidos', v_count);
END;
$function$;

COMMENT ON FUNCTION public.consumir_reservas_orden(text, text, text) IS
  'Consume las reservas de repuestos al entregar una orden. Descuenta en modo drain: tolera que el detalle por deposito este desincronizado en vez de abortar la entrega.';

-- Despues de las dos de arriba: ya nadie la llama.
DROP FUNCTION IF EXISTS public.reserva_orden_pendiente(TEXT);
