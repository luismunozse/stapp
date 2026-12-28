-- Rollback de la 463: vuelve a las funciones de la 284, la 388, la 431 y la 461.

SET LOCAL lock_timeout = '3s';

DROP TRIGGER IF EXISTS ordenes_soltar_reservas_al_eliminar ON public.ordenes_servicio;
DROP FUNCTION IF EXISTS public.trg_soltar_reservas_orden_eliminada();

CREATE OR REPLACE FUNCTION public.reservar_items_cotizacion(p_cotizacion_id text, p_user_id text, p_deposito_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_item              RECORD;
  v_stock             INTEGER;
  v_stock_reservado   INTEGER;
  v_org_id            TEXT;
  v_disponible        INTEGER;
  v_count             INTEGER := 0;
  v_deposito_efectivo TEXT;
  v_ya_reservado      INTEGER;
  v_faltante          INTEGER;
  v_exceso            INTEGER;
BEGIN
  SELECT organization_id INTO v_org_id
  FROM cotizaciones WHERE id = p_cotizacion_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cotización no encontrada';
  END IF;

  -- Se recorre la UNIÓN de lo que la cotización pide HOY y lo que tiene TOMADO
  -- según el libro, no sólo lo primero.
  --
  --   * Agrupado por producto en los dos lados, porque
  --     reserva_cotizacion_pendiente agrupa por inventario_id: comparar ese
  --     agregado contra la cantidad de UNA línea sub-reserva las cotizaciones
  --     con el mismo producto repetido (dos líneas de 3 reservaban 3 en vez de
  --     6), y el formulario agrega líneas sin deduplicar por inventario.
  --
  --   * FULL OUTER JOIN y no sólo las líneas vivas: si el admin BORRA la línea
  --     de un producto, esa fila deja de existir y un loop sobre
  --     items_cotizacion no vuelve a visitarlo nunca — ni acá, ni en
  --     liberar_items_cotizacion, que también itera las líneas. La reserva
  --     quedaba tomada para siempre. Del lado del libro, un producto sin línea
  --     entra con cantidad 0 y cae solo en la rama de exceso, que lo devuelve
  --     entero.
  FOR v_item IN
    SELECT
      COALESCE(li.inventario_id, lib.inventario_id)   AS inventario_id,
      COALESCE(li.cantidad, 0)                        AS cantidad,
      COALESCE(li.descripcion, '(línea eliminada)')   AS descripcion,
      COALESCE(lib.cantidad, 0)                       AS ya_reservado
    FROM (
      SELECT
        ic.inventario_id,
        SUM(ic.cantidad)::INTEGER AS cantidad,
        MIN(ic.descripcion)       AS descripcion
      FROM items_cotizacion ic
      WHERE ic.cotizacion_id = p_cotizacion_id
        AND ic.inventario_id IS NOT NULL
      GROUP BY ic.inventario_id
    ) li
    FULL OUTER JOIN reserva_cotizacion_pendiente(p_cotizacion_id) lib
      ON lib.inventario_id = li.inventario_id
  LOOP
    v_ya_reservado := v_item.ya_reservado;

    -- Se reserva el FALTANTE, no la cantidad entera encima de lo que había:
    -- con cobertura parcial (la solicitud reservó 2 y después un admin editó
    -- la línea a 5) reservar 5 dejaba 7 tomadas para una cotización de 5, y la
    -- venta liberaba 5 dejando 2 colgadas para siempre.
    v_faltante := v_item.cantidad - COALESCE(v_ya_reservado, 0);

    -- Sobre-cobertura: la cotización tiene tomado MÁS de lo que pide ahora
    -- (el catálogo reservó 5 y el admin la editó a 2, o borró la línea entera
    -- y ahora pide 0). Saltear dejaba ese excedente colgado para siempre: la
    -- venta libera LEAST(cantidad_actual, …) y liberar_reserva_catalogo sólo
    -- corre en rechazo o borrado, que el DELETE ni siquiera permite sobre una
    -- cotización ACEPTADA. Hay que devolverlo acá.
    IF v_faltante < 0 THEN
      SELECT stock, stock_reservado INTO v_stock, v_stock_reservado
      FROM inventario
      WHERE id = v_item.inventario_id AND organization_id = v_org_id AND deleted_at IS NULL
      FOR UPDATE;

      IF NOT FOUND THEN
        CONTINUE;
      END IF;

      v_exceso := LEAST(-v_faltante, GREATEST(0, COALESCE(v_stock_reservado, 0)));

      IF v_exceso > 0 THEN
        UPDATE inventario
        SET stock_reservado = stock_reservado - v_exceso
        WHERE id = v_item.inventario_id AND organization_id = v_org_id;

        v_deposito_efectivo := liberar_reserva_deposito(
          v_item.inventario_id, v_org_id, p_deposito_id, v_exceso);

        INSERT INTO movimientos_inventario (
          inventario_id, tipo, cantidad, stock_anterior, stock_posterior,
          referencia_id, referencia_tipo, usuario_id, organization_id,
          observaciones, deposito_id
        ) VALUES (
          v_item.inventario_id, 'LIBERACION_RESERVA', v_exceso,
          v_stock, v_stock,
          p_cotizacion_id, 'COTIZACION', p_user_id, v_org_id,
          'Ajuste: la cotización redujo la cantidad reservada',
          v_deposito_efectivo
        );
      END IF;

      CONTINUE;
    END IF;

    IF v_faltante = 0 THEN
      CONTINUE;
    END IF;

    SELECT stock, stock_reservado INTO v_stock, v_stock_reservado
    FROM inventario
    WHERE id = v_item.inventario_id AND organization_id = v_org_id AND deleted_at IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Producto no encontrado para item "%"', v_item.descripcion;
    END IF;

    v_disponible := v_stock - v_stock_reservado;

    IF v_disponible < v_faltante THEN
      RAISE EXCEPTION 'Stock insuficiente para "%". Disponible: %, Solicitado: %',
        v_item.descripcion, v_disponible, v_faltante;
    END IF;

    UPDATE inventario
    SET stock_reservado = stock_reservado + v_faltante
    WHERE id = v_item.inventario_id AND organization_id = v_org_id;

    v_deposito_efectivo := reservar_stock_deposito(
      v_item.inventario_id, v_org_id, p_deposito_id, v_faltante, false);

    INSERT INTO movimientos_inventario (
      inventario_id, tipo, cantidad, stock_anterior, stock_posterior,
      referencia_id, referencia_tipo, usuario_id, organization_id,
      observaciones, deposito_id
    ) VALUES (
      v_item.inventario_id, 'RESERVA', v_faltante,
      v_stock, v_stock,
      p_cotizacion_id, 'COTIZACION', p_user_id, v_org_id,
      'Reserva por aprobación de cotización',
      v_deposito_efectivo
    );

    v_count := v_count + 1;
  END LOOP;

  RETURN jsonb_build_object('success', true, 'itemsReservados', v_count);
END;
$function$;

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

CREATE OR REPLACE FUNCTION public.consumir_reservas_orden(p_orden_id text, p_user_id text, p_deposito_id text DEFAULT NULL::text)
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

CREATE OR REPLACE FUNCTION public.liberar_reservas_orden(p_orden_id text, p_user_id text, p_deposito_id text DEFAULT NULL::text)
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

CREATE OR REPLACE FUNCTION public.remove_repuesto_inventario(p_repuesto_id text, p_deposito_id text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_inventario_id     TEXT;
  v_cantidad          INTEGER;
  v_orden_id          TEXT;
  v_dep_repuesto      TEXT;
  v_estado            TEXT;
  v_stock             INTEGER;
  v_stock_reservado   INTEGER;
  v_org_id            TEXT;
  v_suc_id            TEXT;
  v_cantidad_liberar  INTEGER;
  v_dep_objetivo      TEXT;
  v_deposito_efectivo TEXT;
BEGIN
  -- Leer el estado ANTES de borrar: una vez borrada la fila ya no se puede
  -- resolver a qué orden pertenecía.
  SELECT ro.inventario_id, ro.cantidad, ro.orden_id, ro.deposito_id,
         os.estado, os.organization_id, os.sucursal_id
  INTO v_inventario_id, v_cantidad, v_orden_id, v_dep_repuesto,
       v_estado, v_org_id, v_suc_id
  FROM repuestos_orden ro
  LEFT JOIN ordenes_servicio os ON os.id = ro.orden_id
  WHERE ro.id = p_repuesto_id
  FOR UPDATE OF ro;

  IF NOT FOUND THEN
    RETURN json_build_object('error', 'Repuesto no encontrado');
  END IF;

  DELETE FROM repuestos_orden WHERE id = p_repuesto_id;

  -- Repuesto manual: nada que devolver al inventario.
  IF v_inventario_id IS NULL THEN
    RETURN json_build_object('success', true);
  END IF;

  SELECT stock, stock_reservado, organization_id
  INTO v_stock, v_stock_reservado, v_org_id
  FROM inventario
  WHERE id = v_inventario_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object('success', true);
  END IF;

  v_dep_objetivo := COALESCE(p_deposito_id, v_dep_repuesto, get_deposito_de_sucursal(v_suc_id));

  IF v_estado IN ('ENTREGADO', 'ENTREGADO_SIN_REPARACION', 'ENTREGADO_SIN_COBRO') THEN
    -- La reserva ya se consumió y el stock físico se descontó al entregar.
    -- Tocar stock_reservado acá le robaría la reserva a otra orden abierta:
    -- lo correcto es devolver la unidad al stock, que es lo que pasó de verdad
    -- (el repuesto no se usó).
    UPDATE inventario
    SET stock = stock + v_cantidad
    WHERE id = v_inventario_id;

    v_deposito_efectivo := incrementar_stock_deposito(
      v_inventario_id, v_org_id, v_dep_objetivo, v_cantidad);

    INSERT INTO movimientos_inventario (
      inventario_id, tipo, cantidad, stock_anterior, stock_posterior,
      referencia_id, referencia_tipo, observaciones, organization_id,
      deposito_id
    ) VALUES (
      v_inventario_id, 'DEVOLUCION', v_cantidad, v_stock, v_stock + v_cantidad,
      v_orden_id, 'orden_servicio',
      'Repuesto removido de orden entregada - devuelto al stock',
      v_org_id,
      v_deposito_efectivo
    );

    RETURN json_build_object('success', true, 'devueltoAlStock', v_cantidad);
  END IF;

  IF v_estado = 'CANCELADO' THEN
    -- liberar_reservas_orden ya liberó la reserva al cancelar y el stock físico
    -- nunca se descontó. No hay nada que ajustar.
    RETURN json_build_object('success', true);
  END IF;

  -- Orden abierta: la reserva sigue viva, se libera (comportamiento previo).
  v_cantidad_liberar := LEAST(v_cantidad, v_stock_reservado);

  IF v_cantidad_liberar > 0 THEN
    UPDATE inventario
    SET stock_reservado = stock_reservado - v_cantidad_liberar
    WHERE id = v_inventario_id;

    v_deposito_efectivo := liberar_reserva_deposito(
      v_inventario_id, v_org_id, v_dep_objetivo, v_cantidad_liberar);

    INSERT INTO movimientos_inventario (
      inventario_id, tipo, cantidad, stock_anterior, stock_posterior,
      referencia_id, referencia_tipo, observaciones, organization_id,
      deposito_id
    ) VALUES (
      v_inventario_id, 'LIBERACION_RESERVA', v_cantidad_liberar, v_stock, v_stock,
      v_orden_id, 'orden_servicio',
      'Reserva liberada - repuesto removido de orden de servicio',
      v_org_id,
      v_deposito_efectivo
    );
  END IF;

  RETURN json_build_object('success', true);
END;
$function$;

DROP FUNCTION IF EXISTS public.soltar_reservas_presupuestos_orden(text, text, text);
DROP FUNCTION IF EXISTS public.ceder_reserva_presupuesto(text, text, integer);
