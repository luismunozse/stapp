-- 461: un repuesto cargado en una orden ya entregada sale del stock.
--
-- add_repuesto_inventario siempre reservaba, y la reserva la consume la entrega.
-- Con la orden ya entregada nadie la consumía: la unidad quedaba reservada para
-- siempre y el stock no bajaba. Un administrador puede cargar repuestos en una
-- orden cerrada, así que pasaba.
--
-- Entregada: descuenta y deja una SALIDA. Cancelada: no mueve nada (reactivarla
-- ya reserva sus repuestos, 431). Abierta: igual que antes.
--
-- NO corrige las reservas que ya quedaron tomadas. Misma firma. Re-ejecutable.
-- Rollback: rollback/461_rollback.sql. Verificacion: verify/461_probes.sql.

SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.add_repuesto_inventario(p_orden_id text, p_inventario_id text, p_cantidad integer, p_deposito_id text DEFAULT NULL::text, p_moneda text DEFAULT NULL::text, p_precio_origen numeric DEFAULT NULL::numeric, p_tipo_cambio numeric DEFAULT NULL::numeric, p_tipo_cambio_fuente text DEFAULT NULL::text, p_precio_venta_local numeric DEFAULT NULL::numeric, p_costo_local numeric DEFAULT NULL::numeric)
 RETURNS json
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_stock             INTEGER;
  v_stock_reservado   INTEGER;
  v_costo             NUMERIC;
  v_precio_venta      NUMERIC;
  v_moneda_item       TEXT;
  v_repuesto_id       TEXT;
  v_org_id            TEXT;
  v_disponible        INTEGER;
  v_deposito_efectivo TEXT;
  v_suc_id            TEXT;
  v_dep_objetivo      TEXT;
  v_error_tc          JSON;
  v_estado            TEXT;
BEGIN
  SELECT stock, stock_reservado, precio_compra, precio_venta, organization_id, moneda
  INTO v_stock, v_stock_reservado, v_costo, v_precio_venta, v_org_id, v_moneda_item
  FROM inventario
  WHERE id = p_inventario_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object('error', 'Item no encontrado');
  END IF;

  v_disponible := v_stock - v_stock_reservado;

  IF v_disponible < p_cantidad THEN
    RETURN json_build_object('error', format('Stock insuficiente. Disponible: %s', v_disponible));
  END IF;

  -- Lock de la orden (con su tenant): la cotizacion de la orden se fija o se
  -- verifica con la orden bloqueada.
  SELECT sucursal_id, estado::TEXT INTO v_suc_id, v_estado
  FROM ordenes_servicio
  WHERE id = p_orden_id AND organization_id = v_org_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN json_build_object('error', 'Orden no encontrada');
  END IF;

  IF v_moneda_item IS NOT NULL THEN
    -- Sin la conversion hecha por la ruta, el numero en divisa se cobraria como
    -- moneda local: se rechaza (codigo anterior al despliegue, o datos que no
    -- coinciden con el catalogo).
    IF p_moneda IS DISTINCT FROM v_moneda_item OR p_precio_origen IS NULL OR p_precio_venta_local IS NULL THEN
      RETURN json_build_object('error', 'El repuesto tiene precio en divisa', 'code', 'ITEM_EN_DIVISA');
    END IF;
    v_error_tc := asegurar_tipo_cambio_orden(p_orden_id, p_tipo_cambio, p_tipo_cambio_fuente);
    IF v_error_tc IS NOT NULL THEN
      RETURN v_error_tc;
    END IF;
  END IF;

  v_dep_objetivo := COALESCE(p_deposito_id, get_deposito_de_sucursal(v_suc_id));

  IF v_estado IN ('ENTREGADO', 'ENTREGADO_SIN_REPARACION', 'ENTREGADO_SIN_COBRO') THEN
    -- 461: ya no hay entrega que consuma una reserva. La pieza salió: se descuenta.
    UPDATE inventario
    SET stock = stock - p_cantidad
    WHERE id = p_inventario_id;

    v_deposito_efectivo := descontar_stock_deposito(
      p_inventario_id, v_org_id, v_dep_objetivo, p_cantidad, false);
  ELSIF v_estado = 'CANCELADO' THEN
    -- 461: una cancelada no reserva; si se reactiva, reactivar_orden_cancelada
    -- toma la reserva de todos sus repuestos.
    v_deposito_efectivo := v_dep_objetivo;
  ELSE
    UPDATE inventario
    SET stock_reservado = stock_reservado + p_cantidad
    WHERE id = p_inventario_id;

    -- Reservar en el detalle por depósito; capturar el depósito EFECTIVO usado.
    v_deposito_efectivo := reservar_stock_deposito(
      p_inventario_id, v_org_id, v_dep_objetivo, p_cantidad, false);
  END IF;

  -- El precio se congela al cargar el repuesto (costo Y venta). En divisa se
  -- guarda el local convertido y la foto de origen.
  IF v_moneda_item IS NOT NULL THEN
    INSERT INTO repuestos_orden (
      orden_id, inventario_id, cantidad, precio_unitario, precio_venta_unitario, deposito_id,
      moneda_origen, precio_origen, tipo_cambio
    )
    VALUES (
      p_orden_id, p_inventario_id, p_cantidad,
      COALESCE(p_costo_local, 0), p_precio_venta_local, v_deposito_efectivo,
      v_moneda_item, p_precio_origen, p_tipo_cambio
    )
    RETURNING id INTO v_repuesto_id;
  ELSE
    INSERT INTO repuestos_orden (
      orden_id, inventario_id, cantidad, precio_unitario, precio_venta_unitario, deposito_id
    )
    VALUES (
      p_orden_id, p_inventario_id, p_cantidad,
      COALESCE(v_costo, 0), COALESCE(v_precio_venta, 0), v_deposito_efectivo
    )
    RETURNING id INTO v_repuesto_id;
  END IF;

  IF v_estado IS DISTINCT FROM 'CANCELADO' THEN
    INSERT INTO movimientos_inventario (
      inventario_id, tipo, cantidad, stock_anterior, stock_posterior,
      referencia_id, referencia_tipo, observaciones, organization_id,
      deposito_id
    ) VALUES (
      p_inventario_id,
      CASE WHEN v_estado LIKE 'ENTREGADO%' THEN 'SALIDA' ELSE 'RESERVA' END,
      p_cantidad, v_stock,
      CASE WHEN v_estado LIKE 'ENTREGADO%' THEN v_stock - p_cantidad ELSE v_stock END,
      p_orden_id, 'orden_servicio',
      CASE WHEN v_estado LIKE 'ENTREGADO%' THEN 'Repuesto cargado con la orden ya entregada'
           ELSE 'Repuesto reservado para orden de servicio' END,
      v_org_id,
      v_deposito_efectivo
    );
  END IF;

  RETURN json_build_object('success', true, 'id', v_repuesto_id);
END;
$function$;
