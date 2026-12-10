-- Rollback de la 424: recibir_orden_compra (313), consolidate_inventario_items (123)
-- y marcar_lotes_vencidos (383) vuelven a su definicion anterior.

CREATE OR REPLACE FUNCTION recibir_orden_compra(
  p_oc_id           TEXT,
  p_user_id         TEXT,
  p_items           JSONB,   -- [{itemId, cantidadRecibida, inventarioId?}]
  p_organization_id TEXT,
  p_request_id      TEXT,
  p_deposito_id     TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
  v_item              JSONB;
  v_ioc               RECORD;
  v_inv_id            TEXT;
  v_inv_stock         INTEGER;
  v_estado            TEXT;
  v_cantidad          INTEGER;
  v_total_pedida      INTEGER := 0;
  v_total_recibida    INTEGER := 0;
  v_nuevo_estado      TEXT;
  v_count             INTEGER := 0;
  v_deposito_efectivo TEXT;
  v_resultado         JSONB;
  v_previo            JSONB;
BEGIN
  -- Idempotencia primero. Si este request ya se aplicó, devolvemos el mismo
  -- resultado sin tocar nada. Si hay otro corriendo con el mismo id, este
  -- INSERT espera el commit del otro y después cae en el EXCEPTION de abajo.
  SELECT resultado INTO v_previo
  FROM recepciones_oc_idempotencia
  WHERE organization_id = p_organization_id
    AND request_id = p_request_id;

  IF FOUND THEN
    RETURN v_previo || jsonb_build_object('repetido', true);
  END IF;

  -- Lock de la OC: serializa recepciones concurrentes sobre la misma orden y
  -- hace que el chequeo de estado valga dentro de la transacción, no antes.
  SELECT estado INTO v_estado
  FROM ordenes_compra
  WHERE id = p_oc_id
    AND organization_id = p_organization_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Orden de compra no encontrada'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_estado NOT IN ('ENVIADA', 'RECIBIDA_PARCIAL') THEN
    RAISE EXCEPTION 'La orden de compra está en estado %', v_estado
      USING ERRCODE = 'P0014';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_cantidad := (v_item->>'cantidadRecibida')::INTEGER;

    IF v_cantidad IS NULL OR v_cantidad <= 0 THEN
      RAISE EXCEPTION 'Cantidad recibida inválida'
        USING ERRCODE = '22023';
    END IF;

    SELECT ioc.*
    INTO v_ioc
    FROM items_orden_compra ioc
    WHERE ioc.id = (v_item->>'itemId')
      AND ioc.orden_compra_id = p_oc_id
    FOR UPDATE;

    -- Antes era CONTINUE: la recepción devolvía éxito y el ítem no se
    -- registraba. Ahora aborta toda la transacción.
    IF NOT FOUND THEN
      RAISE EXCEPTION 'El ítem % no pertenece a esta orden de compra', (v_item->>'itemId')
        USING ERRCODE = 'P0012';
    END IF;

    v_inv_id := COALESCE(v_item->>'inventarioId', v_ioc.inventario_id);

    IF v_inv_id IS NOT NULL THEN
      -- El filtro por organización es lo que cierra la escritura cross-tenant:
      -- el inventarioId viene del cliente.
      SELECT stock INTO v_inv_stock
      FROM inventario
      WHERE id = v_inv_id
        AND organization_id = p_organization_id
        AND deleted_at IS NULL
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'El artículo % no pertenece a tu organización', v_inv_id
          USING ERRCODE = 'P0013';
      END IF;

      IF v_ioc.inventario_id IS NULL THEN
        UPDATE items_orden_compra
        SET inventario_id = v_inv_id
        WHERE id = v_ioc.id;
      END IF;

      UPDATE inventario
      SET stock = stock + v_cantidad,
          updated_at = NOW()
      WHERE id = v_inv_id;

      v_deposito_efectivo := incrementar_stock_deposito(
        v_inv_id, p_organization_id, p_deposito_id, v_cantidad);

      INSERT INTO movimientos_inventario (
        inventario_id, tipo, cantidad, stock_anterior, stock_posterior,
        referencia_id, referencia_tipo, usuario_id, organization_id, observaciones,
        deposito_id
      ) VALUES (
        v_inv_id, 'COMPRA_RECIBIDA', v_cantidad,
        v_inv_stock, v_inv_stock + v_cantidad,
        p_oc_id, 'ORDEN_COMPRA', p_user_id, p_organization_id,
        'Recepción de orden de compra',
        v_deposito_efectivo
      );
    END IF;

    UPDATE items_orden_compra
    SET cantidad_recibida = cantidad_recibida + v_cantidad
    WHERE id = v_ioc.id;

    v_count := v_count + 1;
  END LOOP;

  SELECT SUM(cantidad_pedida), SUM(cantidad_recibida)
  INTO v_total_pedida, v_total_recibida
  FROM items_orden_compra
  WHERE orden_compra_id = p_oc_id;

  IF v_total_recibida >= v_total_pedida THEN
    v_nuevo_estado := 'RECIBIDA';
  ELSIF v_total_recibida > 0 THEN
    v_nuevo_estado := 'RECIBIDA_PARCIAL';
  ELSE
    v_nuevo_estado := 'ENVIADA';
  END IF;

  UPDATE ordenes_compra
  SET estado = v_nuevo_estado,
      fecha_recepcion_real = CASE
        WHEN v_nuevo_estado = 'RECIBIDA' THEN NOW()
        ELSE fecha_recepcion_real
      END
  WHERE id = p_oc_id;

  v_resultado := jsonb_build_object(
    'success', true,
    'itemsRecibidos', v_count,
    'nuevoEstado', v_nuevo_estado
  );

  INSERT INTO recepciones_oc_idempotencia (
    organization_id, orden_compra_id, request_id, resultado
  ) VALUES (
    p_organization_id, p_oc_id, p_request_id, v_resultado
  );

  RETURN v_resultado;

EXCEPTION
  WHEN unique_violation THEN
    -- Otro request con el mismo request_id ganó la carrera. Esta transacción
    -- se descarta entera (nada de lo de arriba quedó aplicado) y devolvemos
    -- el resultado que dejó el ganador.
    SELECT resultado INTO v_previo
    FROM recepciones_oc_idempotencia
    WHERE organization_id = p_organization_id
      AND request_id = p_request_id;

    IF FOUND THEN
      RETURN v_previo || jsonb_build_object('repetido', true);
    END IF;
    RAISE;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION consolidate_inventario_items(
  p_source_id TEXT,
  p_target_id TEXT,
  p_user_id TEXT
)
RETURNS JSONB AS $$
DECLARE
  v_source RECORD;
  v_target RECORD;
  v_org_id TEXT;
  v_stock_source INTEGER;
  v_stock_target_before INTEGER;
  v_stock_target_after INTEGER;
BEGIN
  IF p_source_id = p_target_id THEN
    RAISE EXCEPTION 'El item origen y destino no pueden ser el mismo';
  END IF;

  -- Lock both rows in a stable order to avoid deadlocks when two users
  -- consolidate symmetrically at the same time.
  IF p_source_id < p_target_id THEN
    SELECT * INTO v_source FROM inventario WHERE id = p_source_id FOR UPDATE;
    SELECT * INTO v_target FROM inventario WHERE id = p_target_id FOR UPDATE;
  ELSE
    SELECT * INTO v_target FROM inventario WHERE id = p_target_id FOR UPDATE;
    SELECT * INTO v_source FROM inventario WHERE id = p_source_id FOR UPDATE;
  END IF;

  IF v_source IS NULL THEN
    RAISE EXCEPTION 'Item origen no encontrado';
  END IF;
  IF v_target IS NULL THEN
    RAISE EXCEPTION 'Item destino no encontrado';
  END IF;

  IF v_source.organization_id <> v_target.organization_id THEN
    RAISE EXCEPTION 'Los items pertenecen a organizaciones distintas';
  END IF;

  IF v_source.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'El item origen ya está archivado';
  END IF;
  IF v_target.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'El item destino está archivado';
  END IF;

  -- Stock reservado queda en el origen hasta que las ventas/órdenes asociadas
  -- se liquiden. Bloqueamos la consolidación si hay reservas pendientes para
  -- evitar perder trazabilidad.
  IF COALESCE(v_source.stock_reservado, 0) > 0 THEN
    RAISE EXCEPTION 'El item origen tiene stock reservado (%), liberá las reservas antes de consolidar', v_source.stock_reservado;
  END IF;

  v_org_id := v_source.organization_id;
  v_stock_source := COALESCE(v_source.stock, 0);
  v_stock_target_before := COALESCE(v_target.stock, 0);
  v_stock_target_after := v_stock_target_before + v_stock_source;

  IF v_stock_source > 0 THEN
    -- SALIDA en origen: deja el stock en 0
    UPDATE inventario
       SET stock = 0,
           updated_at = NOW()
     WHERE id = p_source_id;

    INSERT INTO movimientos_inventario (
      inventario_id, tipo, cantidad,
      stock_anterior, stock_posterior,
      referencia_id, referencia_tipo,
      usuario_id, organization_id, observaciones
    ) VALUES (
      p_source_id, 'SALIDA', v_stock_source,
      v_stock_source, 0,
      p_target_id, 'CONSOLIDACION',
      p_user_id, v_org_id,
      'Consolidación: stock movido a ' || v_target.codigo
    );

    -- ENTRADA en destino
    UPDATE inventario
       SET stock = v_stock_target_after,
           updated_at = NOW()
     WHERE id = p_target_id;

    INSERT INTO movimientos_inventario (
      inventario_id, tipo, cantidad,
      stock_anterior, stock_posterior,
      referencia_id, referencia_tipo,
      usuario_id, organization_id, observaciones
    ) VALUES (
      p_target_id, 'ENTRADA', v_stock_source,
      v_stock_target_before, v_stock_target_after,
      p_source_id, 'CONSOLIDACION',
      p_user_id, v_org_id,
      'Consolidación: stock recibido desde ' || v_source.codigo
    );
  END IF;

  -- Archivar origen (soft-delete)
  UPDATE inventario
     SET deleted_at = NOW(),
         deleted_by = p_user_id,
         updated_at = NOW()
   WHERE id = p_source_id;

  RETURN jsonb_build_object(
    'success', true,
    'sourceId', p_source_id,
    'targetId', p_target_id,
    'movedStock', v_stock_source,
    'targetStockAfter', v_stock_target_after
  );
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION marcar_lotes_vencidos(p_organization_id TEXT)
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_lote            inventario_lotes%ROWTYPE;
  v_count           INTEGER := 0;
  v_stock_anterior  INTEGER;
  v_stock_posterior INTEGER;
BEGIN
  IF p_organization_id IS NULL OR p_organization_id = '' THEN
    RAISE EXCEPTION 'marcar_lotes_vencidos: p_organization_id es obligatorio';
  END IF;

  FOR v_lote IN
    SELECT * FROM inventario_lotes
    WHERE organization_id = p_organization_id
      AND estado = 'ACTIVO'
      AND fecha_vencimiento IS NOT NULL
      AND fecha_vencimiento <= CURRENT_DATE
    FOR UPDATE
  LOOP
    -- Solo descontar stock si todavía tenía cantidad
    IF v_lote.cantidad_actual > 0 THEN
      SELECT stock INTO v_stock_anterior FROM inventario
        WHERE id = v_lote.inventario_id
          AND organization_id = p_organization_id
        FOR UPDATE;
      v_stock_anterior := COALESCE(v_stock_anterior, 0);
      v_stock_posterior := GREATEST(v_stock_anterior - v_lote.cantidad_actual, 0);

      UPDATE inventario
        SET stock = v_stock_posterior, updated_at = NOW()
        WHERE id = v_lote.inventario_id
          AND organization_id = p_organization_id;

      IF v_lote.deposito_id IS NOT NULL THEN
        UPDATE inventario_depositos
          SET stock = GREATEST(stock - v_lote.cantidad_actual, 0), updated_at = NOW()
          WHERE inventario_id = v_lote.inventario_id
            AND deposito_id = v_lote.deposito_id
            AND organization_id = p_organization_id;
      END IF;

      INSERT INTO movimientos_inventario (
        inventario_id, tipo, cantidad,
        stock_anterior, stock_posterior,
        deposito_id, referencia_id, referencia_tipo,
        lote_id, organization_id, observaciones
      ) VALUES (
        v_lote.inventario_id, 'AJUSTE', -v_lote.cantidad_actual,
        v_stock_anterior, v_stock_posterior,
        v_lote.deposito_id, v_lote.id, 'LOTE_VENCIDO',
        v_lote.id, v_lote.organization_id,
        format('Lote %s vencido (%s)', v_lote.numero_lote, v_lote.fecha_vencimiento)
      );
    END IF;

    UPDATE inventario_lotes
      SET estado = 'VENCIDO',
          cantidad_actual = 0,
          updated_at = NOW()
      WHERE id = v_lote.id;

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;
