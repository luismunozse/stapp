-- Rollback de la 423: vuelve finalizar_conteo a la definicion de la 170.
-- OJO: la definicion vieja pisa inventario.stock con lo contado en un deposito.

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
      -- Lock + re-read stock actual (puede haber cambiado desde el snapshot).
      -- El ajuste lleva el stock al valor contado, no al delta del snapshot.
      SELECT stock INTO v_stock_actual
      FROM inventario
      WHERE id = v_item.inventario_id
      FOR UPDATE;

      IF NOT FOUND THEN
        CONTINUE;
      END IF;

      UPDATE inventario
      SET stock = v_item.stock_contado
      WHERE id = v_item.inventario_id;

      INSERT INTO movimientos_inventario (
        inventario_id, tipo, cantidad,
        stock_anterior, stock_posterior,
        deposito_id,
        referencia_id, referencia_tipo,
        usuario_id, organization_id, observaciones
      ) VALUES (
        v_item.inventario_id, 'AJUSTE',
        v_item.stock_contado - v_stock_actual,
        v_stock_actual, v_item.stock_contado,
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
