-- 423: finalizar un conteo por deposito ya no pisa el stock total.
--
-- La 170 hacia `UPDATE inventario SET stock = stock_contado` aunque el conteo
-- fuera de UN deposito (el snapshot sale de inventario_depositos): con 10 en A
-- y 20 en B, contar 9 en A dejaba el total en 9 en vez de 29. Ademas nunca
-- escribia inventario_depositos, ni siquiera en el conteo global.
--
-- Ahora:
--   * conteo con deposito: el deposito queda en lo contado y el total se mueve
--     por la diferencia contra el stock ACTUAL de ese deposito;
--   * conteo global: el total queda en lo contado y el detalle acompana
--     (incrementar en el principal / drenar), si la org tiene principal.
-- El movimiento AJUSTE registra el antes y el despues del total.
--
-- No corrige conteos ya finalizados con la regla vieja.

CREATE OR REPLACE FUNCTION finalizar_conteo(
  p_conteo_id TEXT,
  p_user_id   TEXT,
  p_forzar    BOOLEAN DEFAULT false  -- true = permite finalizar con items sin contar
) RETURNS JSONB AS $$
DECLARE
  v_conteo RECORD;
  v_pendientes INTEGER;
  v_item RECORD;
  v_stock_actual INTEGER;
  v_stock_deposito INTEGER;
  v_delta INTEGER;
  v_stock_nuevo INTEGER;
  v_ajustados INTEGER := 0;
BEGIN
  SELECT * INTO v_conteo
  FROM conteos_inventario
  WHERE id = p_conteo_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conteo no encontrado' USING ERRCODE = 'P0002';
  END IF;

  IF v_conteo.estado <> 'EN_PROGRESO' THEN
    RAISE EXCEPTION 'Conteo no está en progreso (estado: %)', v_conteo.estado
      USING ERRCODE = '22023';
  END IF;

  IF NOT p_forzar THEN
    SELECT COUNT(*) INTO v_pendientes
    FROM conteos_items
    WHERE conteo_id = p_conteo_id AND stock_contado IS NULL;

    IF v_pendientes > 0 THEN
      RAISE EXCEPTION 'Hay % items sin contar. Cargá todos o usá p_forzar=true', v_pendientes
        USING ERRCODE = '22023';
    END IF;
  END IF;

  IF v_conteo.aplicar_ajustes THEN
    FOR v_item IN
      SELECT ci.inventario_id, ci.stock_sistema, ci.stock_contado, ci.diferencia, ci.observaciones
      FROM conteos_items ci
      WHERE ci.conteo_id = p_conteo_id
        AND ci.stock_contado IS NOT NULL
        AND ci.diferencia <> 0
    LOOP
      -- Lock del articulo + stock total actual (puede haber cambiado desde el snapshot).
      SELECT stock INTO v_stock_actual
      FROM inventario
      WHERE id = v_item.inventario_id
      FOR UPDATE;

      IF NOT FOUND THEN
        CONTINUE;
      END IF;

      IF v_conteo.deposito_id IS NOT NULL THEN
        -- Conteo de UN deposito: lo contado es el stock de ese deposito, no el
        -- total. Se lleva el deposito al valor contado y el total se mueve por
        -- la misma diferencia.
        PERFORM asegurar_fila_deposito(v_item.inventario_id, v_conteo.deposito_id, v_conteo.organization_id);

        SELECT stock INTO v_stock_deposito
        FROM inventario_depositos
        WHERE inventario_id = v_item.inventario_id AND deposito_id = v_conteo.deposito_id
        FOR UPDATE;

        v_delta := v_item.stock_contado - v_stock_deposito;

        UPDATE inventario_depositos
        SET stock = v_item.stock_contado,
            stock_reservado = LEAST(stock_reservado, v_item.stock_contado),
            updated_at = NOW()
        WHERE inventario_id = v_item.inventario_id AND deposito_id = v_conteo.deposito_id;
      ELSE
        -- Conteo global: lo contado es el total. El detalle por deposito
        -- acompana: lo que sobra entra al principal, lo que falta se drena.
        v_delta := v_item.stock_contado - v_stock_actual;

        IF get_deposito_principal(v_conteo.organization_id) IS NOT NULL THEN
          IF v_delta > 0 THEN
            PERFORM incrementar_stock_deposito(v_item.inventario_id, v_conteo.organization_id, NULL, v_delta);
          ELSIF v_delta < 0 THEN
            PERFORM descontar_stock_deposito(v_item.inventario_id, v_conteo.organization_id, NULL, -v_delta, false);
          END IF;
        END IF;
      END IF;

      IF v_delta = 0 THEN
        CONTINUE;
      END IF;

      v_stock_nuevo := GREATEST(v_stock_actual + v_delta, 0);

      UPDATE inventario
      SET stock = v_stock_nuevo
      WHERE id = v_item.inventario_id;

      INSERT INTO movimientos_inventario (
        inventario_id, tipo, cantidad,
        stock_anterior, stock_posterior,
        deposito_id,
        referencia_id, referencia_tipo,
        usuario_id, organization_id, observaciones
      ) VALUES (
        v_item.inventario_id, 'AJUSTE',
        v_stock_nuevo - v_stock_actual,
        v_stock_actual, v_stock_nuevo,
        v_conteo.deposito_id,
        p_conteo_id, 'CONTEO',
        p_user_id, v_conteo.organization_id,
        COALESCE(
          'Conteo físico "' || v_conteo.nombre || '"' ||
          CASE WHEN v_item.observaciones IS NOT NULL THEN ' — ' || v_item.observaciones ELSE '' END,
          'Conteo físico'
        )
      );

      v_ajustados := v_ajustados + 1;
    END LOOP;
  END IF;

  UPDATE conteos_inventario
  SET estado = 'FINALIZADO',
      finalizado_por = p_user_id,
      finalizado_at = NOW(),
      items_ajustados = v_ajustados
  WHERE id = p_conteo_id;

  RETURN jsonb_build_object(
    'success', true,
    'conteoId', p_conteo_id,
    'itemsAjustados', v_ajustados,
    'aplicoAjustes', v_conteo.aplicar_ajustes
  );
END;
$$ LANGUAGE plpgsql;
