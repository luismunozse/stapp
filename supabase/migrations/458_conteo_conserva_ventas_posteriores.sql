-- 458: finalizar un conteo ya no borra lo vendido despues de contar.
--
-- finalizar_conteo llevaba el stock a lo contado. Con 10 en sistema se cuentan 9,
-- despues se venden 2 (sistema 8, estante 7) y al finalizar quedaba en 9: dos
-- unidades que no existen.
--
-- Ahora, al anotar lo contado, un trigger guarda el stock de ese momento en
-- stock_sistema (la columna diferencia se recalcula sola) y finalizar aplica esa
-- diferencia sobre el stock actual.
--
-- Lo contado antes de esta migracion queda con foto_al_contar = false y se
-- finaliza con la regla anterior. Re-ejecutable.
-- Rollback: rollback/458_rollback.sql. Verificacion: verify/458_probes.sql.

SET LOCAL lock_timeout = '3s';

ALTER TABLE conteos_items ADD COLUMN IF NOT EXISTS foto_al_contar BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN conteos_items.foto_al_contar IS
  'true = stock_sistema es el stock del momento en que se conto el item (458), no el del inicio del conteo.';

CREATE OR REPLACE FUNCTION public.conteos_items_foto_al_contar()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_deposito_id TEXT;
  v_stock INTEGER;
BEGIN
  SELECT c.deposito_id INTO v_deposito_id FROM conteos_inventario c WHERE c.id = NEW.conteo_id;

  IF v_deposito_id IS NOT NULL THEN
    SELECT d.stock INTO v_stock FROM inventario_depositos d
     WHERE d.inventario_id = NEW.inventario_id AND d.deposito_id = v_deposito_id;
    v_stock := COALESCE(v_stock, 0);
  ELSE
    SELECT i.stock INTO v_stock FROM inventario i WHERE i.id = NEW.inventario_id;
  END IF;

  IF v_stock IS NOT NULL THEN
    NEW.stock_sistema := v_stock;
    NEW.foto_al_contar := true;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.conteos_items_foto_al_contar() FROM PUBLIC, anon, authenticated;

-- Solo cuando cambia lo contado: editar la observacion no saca otra foto.
DROP TRIGGER IF EXISTS conteos_items_foto_al_contar ON conteos_items;
CREATE TRIGGER conteos_items_foto_al_contar
  BEFORE UPDATE OF stock_contado ON conteos_items
  FOR EACH ROW
  WHEN (NEW.stock_contado IS NOT NULL AND NEW.stock_contado IS DISTINCT FROM OLD.stock_contado)
  EXECUTE FUNCTION public.conteos_items_foto_al_contar();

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
      SELECT ci.inventario_id, ci.stock_sistema, ci.stock_contado, ci.diferencia, ci.observaciones,
             ci.foto_al_contar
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

        -- 458: se corrige la diferencia hallada al contar; lo que se movio despues queda.
        v_delta := CASE WHEN v_item.foto_al_contar
                        THEN GREATEST(v_item.diferencia, -v_stock_deposito)
                        ELSE v_item.stock_contado - v_stock_deposito END;

        UPDATE inventario_depositos
        SET stock = v_stock_deposito + v_delta,
            stock_reservado = LEAST(stock_reservado, v_stock_deposito + v_delta),
            updated_at = NOW()
        WHERE inventario_id = v_item.inventario_id AND deposito_id = v_conteo.deposito_id;
      ELSE
        -- Conteo global: lo contado es el total. El detalle por deposito
        -- acompana: lo que sobra entra al principal, lo que falta se drena.
        v_delta := CASE WHEN v_item.foto_al_contar
                        THEN GREATEST(v_item.diferencia, -v_stock_actual)
                        ELSE v_item.stock_contado - v_stock_actual END;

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
