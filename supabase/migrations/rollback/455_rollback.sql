-- Rollback de 455 (multimoneda S7). Revertir el codigo antes: "Cambiar cotizacion" de un
-- presupuesto llama a recotizar_cotizacion. Los presupuestos con lineas en divisa conservan su foto
-- de origen y sus montos locales; no se pierden datos.
-- Restaura el texto de la 443 (asegurar_tipo_cambio_orden), la 182 y la 183.
SET LOCAL lock_timeout = '3s';

DROP FUNCTION IF EXISTS public.recotizar_cotizacion(TEXT, TEXT, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, TEXT, JSONB);

CREATE OR REPLACE FUNCTION asegurar_tipo_cambio_orden(
  p_orden_id TEXT,
  p_tipo_cambio NUMERIC,
  p_tipo_cambio_fuente TEXT
)
RETURNS JSON AS $$
DECLARE
  v_actual NUMERIC;
BEGIN
  IF p_tipo_cambio IS NULL OR p_tipo_cambio <= 0 THEN
    RETURN json_build_object('error', 'Falta la cotización para la línea en divisa', 'code', 'SIN_COTIZACION');
  END IF;

  SELECT tipo_cambio INTO v_actual FROM ordenes_servicio WHERE id = p_orden_id;

  -- Sin lineas en divisa (se borraron todas) la cotizacion vieja ya no ata a
  -- nadie: la nueva linea fija la del dia.
  IF v_actual IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM repuestos_orden WHERE orden_id = p_orden_id AND moneda_origen IS NOT NULL)
     AND NOT EXISTS (SELECT 1 FROM servicios_orden WHERE orden_id = p_orden_id AND moneda_origen IS NOT NULL) THEN
    v_actual := NULL;
  END IF;

  IF v_actual IS NULL THEN
    UPDATE ordenes_servicio
       SET tipo_cambio = p_tipo_cambio,
           tipo_cambio_fuente = p_tipo_cambio_fuente
     WHERE id = p_orden_id;
    RETURN NULL;
  END IF;

  IF v_actual <> p_tipo_cambio THEN
    RETURN json_build_object(
      'error', 'La cotización de la orden cambió',
      'code', 'COTIZACION_ORDEN',
      'tipo_cambio', v_actual
    );
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION asegurar_tipo_cambio_orden(TEXT, NUMERIC, TEXT) IS
  'Multimoneda S6 (443): con la orden ya bloqueada, fija ordenes_servicio.tipo_cambio con la primera linea en divisa o verifica que la linea use la misma. NULL = ok; JSON = error.';

CREATE OR REPLACE FUNCTION snapshot_costo_items_cotizacion()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.estado = 'ACEPTADA' AND (OLD.estado IS DISTINCT FROM 'ACEPTADA') THEN
    UPDATE items_cotizacion ic
    SET costo_unitario = i.precio_compra
    FROM inventario i
    WHERE ic.cotizacion_id = NEW.id
      AND ic.inventario_id = i.id
      AND ic.costo_unitario IS NULL
      AND i.precio_compra IS NOT NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION snapshot_costo_items_cotizacion() IS
  'Al aceptar cotización, copia inventario.precio_compra a items_cotizacion.costo_unitario para preservar snapshot histórico aunque cambie precio_compra después.';

CREATE OR REPLACE FUNCTION snapshot_costo_item_nuevo()
RETURNS TRIGGER AS $$
DECLARE
  v_estado TEXT;
  v_precio NUMERIC;
BEGIN
  IF NEW.inventario_id IS NULL OR NEW.costo_unitario IS NOT NULL THEN
    RETURN NEW;
  END IF;

  SELECT estado INTO v_estado FROM cotizaciones WHERE id = NEW.cotizacion_id;
  IF v_estado IS NULL OR v_estado <> 'ACEPTADA' THEN
    RETURN NEW;
  END IF;

  SELECT precio_compra INTO v_precio FROM inventario WHERE id = NEW.inventario_id;
  IF v_precio IS NOT NULL THEN
    NEW.costo_unitario := v_precio;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION snapshot_costo_item_nuevo() IS
  'BEFORE INSERT en items_cotizacion: si cotización padre ya es ACEPTADA y el item viene linkeado a inventario sin costo_unitario explícito, snapshot precio_compra automáticamente.';

NOTIFY pgrst, 'reload schema';
