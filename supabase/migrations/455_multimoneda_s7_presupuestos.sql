-- ============================================================================
-- 455 (multimoneda S7): presupuestos con lineas en divisa.
--
-- Spec: docs/superpowers/specs/2026-11-11-multimoneda-design.md (REQ-5).
--
-- Invariantes:
--   * Los montos de siempre (precio_unitario, costo_unitario, subtotal, iva,
--     total) siguen en moneda LOCAL. La divisa vive en la foto de origen de la
--     linea (items_cotizacion.moneda_origen / precio_origen / tipo_cambio, 365).
--   * Una sola cotizacion por presupuesto: cotizaciones.tipo_cambio (082), con
--     tipo_cambio_fuente y tipo_cambio_en (407). Con lineas en divisa, las de
--     todas las lineas y la del presupuesto son la misma.
--   * items_cotizacion.moneda_item (082) queda obsoleto: no se lee ni se escribe.
--
-- Funciones:
--   1. recotizar_cotizacion (nueva): "Cambiar cotizacion" de un presupuesto
--      (REQ-5.3), espejo de recotizar_orden (443).
--   2. asegurar_tipo_cambio_orden (ultima definicion: 443): una orden que nacio
--      de un presupuesto con lineas en divisa ya tiene cotizacion, aunque
--      todavia no tenga lineas propias en divisa (REQ-5.4).
--   3. snapshot_costo_items_cotizacion (182) y snapshot_costo_item_nuevo (183):
--      copiaban inventario.precio_compra crudo como costo local. Con un articulo
--      en divisa, USD 10 quedaba guardado como $10. Pasan a la regla de la 428:
--      en divisa solo vale con la cotizacion guardada en la linea; sin ella el
--      costo queda NULL (desconocido).
--
-- Compatible hacia atras: ninguna firma cambia, y el codigo anterior no llama a
-- la funcion nueva. Solo funciones: no toca tablas ni datos. Re-ejecutable.
-- Sin BEGIN/COMMIT: scripts/db-run.mjs envuelve el archivo (dry-run por defecto).
--
-- Rollback: rollback/455_rollback.sql. Probes: verify/455_probes.sql.
-- ============================================================================

SET LOCAL lock_timeout = '3s';

-- ----------------------------------------------------------------------------
-- 1. Cambiar cotizacion de un presupuesto (REQ-5.3)
--
-- p_lineas: [{ "id": "...", "precio_local": 123.45 }] con TODAS las lineas en
-- divisa, recalculadas por la ruta desde precio_origen (lib/currency/convert.ts
-- es la unica implementacion de la conversion). Si el presupuesto tiene otras, o
-- su cotizacion ya no es p_tipo_cambio_anterior, responde un error y no toca nada.
--
-- Los totales se calculan igual que en POST/PUT /api/cotizaciones: neto por
-- linea con su descuento, descuento global, IVA. El costo no se recalcula.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION recotizar_cotizacion(
  p_cotizacion_id TEXT,
  p_organization_id TEXT,
  p_tipo_cambio_anterior NUMERIC,
  p_tipo_cambio_nuevo NUMERIC,
  p_tipo_cambio_fuente TEXT,
  p_modo TEXT,
  p_motivo TEXT,
  p_usuario_id TEXT,
  p_lineas JSONB
)
RETURNS JSON AS $$
DECLARE
  v_cot cotizaciones%ROWTYPE;
  v_orden ordenes_servicio%ROWTYPE;
  v_motivo TEXT := NULLIF(btrim(COALESCE(p_motivo, ''), E' \t\r\n'), '');
  v_en_divisa INT;
  v_pedidas INT;
  v_validas INT;
  v_subtotal NUMERIC;
  v_descuento NUMERIC := 0;
  v_iva NUMERIC;
  v_monto_orden NUMERIC;
  v_total_nuevo NUMERIC;
BEGIN
  SELECT * INTO v_cot
  FROM cotizaciones
  WHERE id = p_cotizacion_id AND organization_id = p_organization_id AND deleted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN json_build_object('error', 'Presupuesto no encontrado', 'code', 'NO_ENCONTRADA');
  END IF;

  IF v_cot.estado::text NOT IN ('BORRADOR', 'ENVIADA')
     OR v_cot.venta_id IS NOT NULL
     OR v_cot.convertida_a_orden_id IS NOT NULL
     OR v_cot.reemplazada_por IS NOT NULL THEN
    RETURN json_build_object('error', 'El presupuesto ya está cerrado: la cotización no se puede cambiar', 'code', 'ESTADO');
  END IF;

  -- El total del presupuesto mueve el monto de su orden: mismos limites que
  -- recotizar_orden.
  IF v_cot.orden_id IS NOT NULL THEN
    SELECT * INTO v_orden
    FROM ordenes_servicio
    WHERE id = v_cot.orden_id AND organization_id = p_organization_id
    FOR UPDATE;
    IF FOUND THEN
      IF v_orden.estado::text NOT IN ('RECIBIDO', 'EN_DIAGNOSTICO', 'PRESUPUESTADO', 'APROBADO', 'EN_REPARACION', 'ESPERANDO_REPUESTO', 'REPARADO') THEN
        RETURN json_build_object('error', 'La orden de este presupuesto ya está cerrada: la cotización no se puede cambiar', 'code', 'ESTADO');
      END IF;
      IF COALESCE(v_orden.total_cobrado, 0) > 0
         AND COALESCE(v_orden.total_cobrado, 0) >= COALESCE(v_orden.costo_final, v_orden.presupuesto, 0) THEN
        RETURN json_build_object('error', 'La orden de este presupuesto ya está cobrada por completo', 'code', 'COBRADA');
      END IF;
    END IF;
  END IF;

  IF v_cot.tipo_cambio IS DISTINCT FROM p_tipo_cambio_anterior THEN
    RETURN json_build_object('error', 'La cotización del presupuesto cambió. Volvé a abrir el cambio de cotización.', 'code', 'COTIZACION_PRESUPUESTO', 'tipo_cambio', v_cot.tipo_cambio);
  END IF;
  IF p_tipo_cambio_nuevo IS NULL OR p_tipo_cambio_nuevo <= 0 THEN
    RETURN json_build_object('error', 'La cotización debe ser mayor a 0', 'code', 'COTIZACION_INVALIDA');
  END IF;
  IF p_modo IS NULL OR p_modo NOT IN ('HOY', 'MANUAL') THEN
    RETURN json_build_object('error', 'Modo inválido', 'code', 'MODO');
  END IF;
  IF p_modo = 'MANUAL' AND v_motivo IS NULL THEN
    RETURN json_build_object('error', 'Indicá el motivo de la cotización manual', 'code', 'MOTIVO');
  END IF;

  SELECT count(*) INTO v_en_divisa
  FROM items_cotizacion WHERE cotizacion_id = p_cotizacion_id AND moneda_origen IS NOT NULL;
  IF v_en_divisa = 0 THEN
    RETURN json_build_object('error', 'El presupuesto no tiene líneas en divisa', 'code', 'SIN_LINEAS');
  END IF;

  v_pedidas := COALESCE(jsonb_array_length(p_lineas), 0);
  SELECT count(DISTINCT i.id) INTO v_validas
  FROM jsonb_array_elements(COALESCE(p_lineas, '[]'::jsonb)) l
  JOIN items_cotizacion i ON i.id = l->>'id'
   AND i.cotizacion_id = p_cotizacion_id AND i.moneda_origen IS NOT NULL
  WHERE (l->>'precio_local')::numeric > 0;
  IF v_validas <> v_en_divisa OR v_pedidas <> v_en_divisa THEN
    RETURN json_build_object('error', 'Las líneas del presupuesto cambiaron. Volvé a abrir el cambio de cotización.', 'code', 'LINEAS_CAMBIARON');
  END IF;

  UPDATE items_cotizacion i
     SET precio_unitario = (l->>'precio_local')::numeric,
         tipo_cambio = p_tipo_cambio_nuevo
    FROM jsonb_array_elements(p_lineas) l
   WHERE i.id = l->>'id' AND i.cotizacion_id = p_cotizacion_id;

  -- Neto de la linea: mismo calculo que calcItemNeto en las rutas.
  UPDATE items_cotizacion i
     SET subtotal = CASE
       WHEN COALESCE(i.descuento_valor, 0) <= 0 THEN i.cantidad * i.precio_unitario
       WHEN i.descuento_tipo = 'fijo' THEN GREATEST(0, i.cantidad * i.precio_unitario - i.descuento_valor)
       ELSE GREATEST(0, i.cantidad * i.precio_unitario * (1 - i.descuento_valor / 100))
     END
   WHERE i.cotizacion_id = p_cotizacion_id AND i.moneda_origen IS NOT NULL;

  -- La suma va sin redondear por linea, como en las rutas.
  SELECT COALESCE(SUM(CASE
       WHEN COALESCE(i.descuento_valor, 0) <= 0 THEN i.cantidad * i.precio_unitario
       WHEN i.descuento_tipo = 'fijo' THEN GREATEST(0, i.cantidad * i.precio_unitario - i.descuento_valor)
       ELSE GREATEST(0, i.cantidad * i.precio_unitario * (1 - i.descuento_valor / 100))
     END), 0) INTO v_subtotal
  FROM items_cotizacion i WHERE i.cotizacion_id = p_cotizacion_id;

  IF COALESCE(v_cot.descuento_global_valor, 0) > 0 THEN
    v_descuento := CASE WHEN v_cot.descuento_global_tipo = 'fijo'
      THEN LEAST(v_cot.descuento_global_valor, v_subtotal)
      ELSE v_subtotal * v_cot.descuento_global_valor / 100 END;
  END IF;
  v_iva := (v_subtotal - v_descuento) * COALESCE(v_cot.iva_porcentaje, 0) / 100;

  UPDATE cotizaciones
     SET subtotal = v_subtotal,
         iva = v_iva,
         total = v_subtotal - v_descuento + v_iva,
         tipo_cambio = p_tipo_cambio_nuevo,
         tipo_cambio_fuente = p_tipo_cambio_fuente,
         tipo_cambio_en = NOW()
   WHERE id = p_cotizacion_id
   RETURNING total INTO v_total_nuevo;

  -- Mismo recalculo que hace el PUT del presupuesto sobre su orden.
  IF v_orden.id IS NOT NULL THEN
    v_monto_orden := suma_lineas_orden(v_orden.id);
    UPDATE ordenes_servicio
       SET presupuesto = v_monto_orden, costo_final = v_monto_orden
     WHERE id = v_orden.id;

    -- Evento interno (no esta en EVENTOS_PUBLICOS del seguimiento).
    INSERT INTO orden_eventos (orden_id, organization_id, tipo, descripcion, metadata, created_by)
    VALUES (
      v_orden.id, p_organization_id, 'COTIZACION_CAMBIADA',
      format('Cotización del presupuesto %s cambiada de %s a %s', v_cot.numero_cotizacion,
             COALESCE(trim_scale(p_tipo_cambio_anterior)::text, '-'), trim_scale(p_tipo_cambio_nuevo)),
      jsonb_build_object(
        'cotizacionId', p_cotizacion_id,
        'modo', p_modo,
        'motivo', v_motivo,
        'tipoCambioAnterior', p_tipo_cambio_anterior,
        'tipoCambioNuevo', p_tipo_cambio_nuevo,
        'fuente', p_tipo_cambio_fuente,
        'totalAnterior', v_cot.total,
        'totalNuevo', v_total_nuevo,
        'lineas', v_en_divisa
      ),
      p_usuario_id
    );
  END IF;

  INSERT INTO recotizaciones (
    organization_id, documento_tipo, documento_id, modo, tipo_cambio_anterior, tipo_cambio_nuevo,
    motivo, total_anterior, total_nuevo, lineas_afectadas, usuario_id
  ) VALUES (
    p_organization_id, 'COTIZACION', p_cotizacion_id, p_modo, p_tipo_cambio_anterior, p_tipo_cambio_nuevo,
    v_motivo, v_cot.total, v_total_nuevo, v_en_divisa, p_usuario_id
  );

  RETURN json_build_object(
    'success', true,
    'tipoCambio', p_tipo_cambio_nuevo,
    'totalAnterior', v_cot.total,
    'totalNuevo', v_total_nuevo,
    'lineas', v_en_divisa
  );
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION recotizar_cotizacion(TEXT, TEXT, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, TEXT, JSONB) IS
  'Multimoneda S7 (455): Cambiar cotizacion de un presupuesto en BORRADOR o ENVIADA. Aplica los precios que manda la ruta (desde precio_origen), recalcula totales y el monto de su orden, y deja recotizaciones.';

-- ----------------------------------------------------------------------------
-- 2. La orden hereda la cotizacion del presupuesto del que nacio
--    (texto de la 443 + el tercer NOT EXISTS)
-- ----------------------------------------------------------------------------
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
  -- nadie: la nueva linea fija la del dia. Las lineas en divisa del presupuesto
  -- del que nacio la orden (455) atan igual que las propias.
  IF v_actual IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM repuestos_orden WHERE orden_id = p_orden_id AND moneda_origen IS NOT NULL)
     AND NOT EXISTS (SELECT 1 FROM servicios_orden WHERE orden_id = p_orden_id AND moneda_origen IS NOT NULL)
     AND NOT EXISTS (
       SELECT 1
         FROM cotizaciones c
         JOIN items_cotizacion i ON i.cotizacion_id = c.id
        WHERE c.orden_id = p_orden_id
          AND c.convertida_a_orden_id = p_orden_id
          AND c.deleted_at IS NULL
          AND c.reemplazada_por IS NULL
          AND c.estado::text <> 'RECHAZADA'
          AND i.moneda_origen IS NOT NULL) THEN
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
  'Multimoneda (443, 455): con la orden ya bloqueada, fija ordenes_servicio.tipo_cambio con la primera linea en divisa o verifica que la linea use la misma. Una orden nacida de un presupuesto con lineas en divisa conserva la heredada. NULL = ok; JSON = error.';

-- ----------------------------------------------------------------------------
-- 3. Snapshot del costo al aceptar: el precio de compra en divisa no es un
--    costo local (misma regla que costo_repuestos_orden, 428)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION snapshot_costo_items_cotizacion()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.estado = 'ACEPTADA' AND (OLD.estado IS DISTINCT FROM 'ACEPTADA') THEN
    UPDATE items_cotizacion ic
    SET costo_unitario = CASE WHEN i.moneda IS NULL THEN i.precio_compra
                              ELSE ROUND(i.precio_compra * ic.tipo_cambio, 2) END
    FROM inventario i
    WHERE ic.cotizacion_id = NEW.id
      AND ic.inventario_id = i.id
      AND ic.costo_unitario IS NULL
      AND i.precio_compra IS NOT NULL
      AND (i.moneda IS NULL OR (ic.moneda_origen = i.moneda AND ic.tipo_cambio > 0));
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION snapshot_costo_items_cotizacion() IS
  'Al aceptar cotización, copia inventario.precio_compra a items_cotizacion.costo_unitario para preservar snapshot histórico aunque cambie precio_compra después. Un artículo en divisa se convierte con la cotización guardada en la línea; sin ella el costo queda NULL (455).';

CREATE OR REPLACE FUNCTION snapshot_costo_item_nuevo()
RETURNS TRIGGER AS $$
DECLARE
  v_estado TEXT;
  v_precio NUMERIC;
  v_moneda TEXT;
BEGIN
  IF NEW.inventario_id IS NULL OR NEW.costo_unitario IS NOT NULL THEN
    RETURN NEW;
  END IF;

  SELECT estado INTO v_estado FROM cotizaciones WHERE id = NEW.cotizacion_id;
  IF v_estado IS NULL OR v_estado <> 'ACEPTADA' THEN
    RETURN NEW;
  END IF;

  SELECT precio_compra, moneda INTO v_precio, v_moneda FROM inventario WHERE id = NEW.inventario_id;
  IF v_precio IS NOT NULL THEN
    IF v_moneda IS NULL THEN
      NEW.costo_unitario := v_precio;
    ELSIF NEW.moneda_origen = v_moneda AND NEW.tipo_cambio > 0 THEN
      NEW.costo_unitario := ROUND(v_precio * NEW.tipo_cambio, 2);
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION snapshot_costo_item_nuevo() IS
  'BEFORE INSERT en items_cotizacion: si cotización padre ya es ACEPTADA y el item viene linkeado a inventario sin costo_unitario explícito, snapshot precio_compra automáticamente. En divisa, convertido con la cotización de la línea; sin ella queda NULL (455).';

-- ----------------------------------------------------------------------------
-- 4. Permisos: solo service_role (como la 443). Las de trigger no cambian.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_fn RECORD;
BEGIN
  FOR v_fn IN
    SELECT p.oid::regprocedure AS firma
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname IN ('recotizar_cotizacion', 'asegurar_tipo_cambio_orden')
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', v_fn.firma);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', v_fn.firma);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
