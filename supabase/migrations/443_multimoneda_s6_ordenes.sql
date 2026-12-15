-- ============================================================================
-- 443 (multimoneda S6): repuestos y servicios en divisa dentro de las ordenes.
--
-- Spec: docs/superpowers/specs/2026-11-11-multimoneda-design.md (REQ-4).
--
-- Invariantes:
--   * Los montos de siempre (precio_unitario, precio_venta_unitario, presupuesto,
--     costo_final) siguen en moneda LOCAL. La divisa vive en la foto de origen de
--     cada linea (moneda_origen, precio_origen, tipo_cambio, de la 365).
--   * Una sola cotizacion por orden (REQ-4.1/4.4): la primera linea en divisa fija
--     ordenes_servicio.tipo_cambio; las siguientes deben traer ese mismo valor. Si
--     la ruta trae otro (alguien la cambio mientras tanto), la RPC responde
--     code = 'COTIZACION_ORDEN' con la vigente y la ruta reintenta con esa.
--   * La conversion (redondeo incluido) se calcula en TypeScript
--     (lib/currency/convert.ts, unica implementacion); la base solo valida y guarda.
--
-- Funciones:
--   1. asegurar_tipo_cambio_orden: helper interno (con la orden ya bloqueada).
--   2. add_repuesto_inventario: gana p_moneda, p_precio_origen, p_tipo_cambio,
--      p_tipo_cambio_fuente, p_precio_venta_local y p_costo_local (todos DEFAULT
--      NULL: las llamadas viejas siguen andando para items en moneda local).
--      Un item en divisa sin esos datos se rechaza (code ITEM_EN_DIVISA).
--   3. agregar_servicio_orden: gana p_moneda, p_precio_origen, p_tipo_cambio y
--      p_tipo_cambio_fuente (DEFAULT NULL).
--   4. agregar_repuesto_manual_divisa_orden: alta de un repuesto manual con
--      precio en divisa, con la orden bloqueada.
--   5. recotizar_orden: "Cambiar cotizacion" (REQ-4.5).
--
-- Re-ejecutable. Las firmas viejas se borran antes de crear las nuevas: con
-- otra firma, CREATE OR REPLACE crearia una sobrecarga ambigua.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Helper: fija o verifica la cotizacion de la orden. La orden YA debe estar
--    bloqueada (FOR UPDATE) por quien llama. Devuelve NULL si todo bien, o el
--    JSON de error para devolver tal cual.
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

-- ----------------------------------------------------------------------------
-- 2. add_repuesto_inventario
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.add_repuesto_inventario(TEXT, TEXT, INTEGER, TEXT);

CREATE OR REPLACE FUNCTION public.add_repuesto_inventario(
  p_orden_id TEXT,
  p_inventario_id TEXT,
  p_cantidad INTEGER,
  p_deposito_id TEXT DEFAULT NULL,
  p_moneda TEXT DEFAULT NULL,
  p_precio_origen NUMERIC DEFAULT NULL,
  p_tipo_cambio NUMERIC DEFAULT NULL,
  p_tipo_cambio_fuente TEXT DEFAULT NULL,
  p_precio_venta_local NUMERIC DEFAULT NULL,
  p_costo_local NUMERIC DEFAULT NULL
)
RETURNS JSON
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
  SELECT sucursal_id INTO v_suc_id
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

  UPDATE inventario
  SET stock_reservado = stock_reservado + p_cantidad
  WHERE id = p_inventario_id;

  -- Reservar en el detalle por depósito; capturar el depósito EFECTIVO usado.
  v_deposito_efectivo := reservar_stock_deposito(
    p_inventario_id, v_org_id, v_dep_objetivo, p_cantidad, false);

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

  INSERT INTO movimientos_inventario (
    inventario_id, tipo, cantidad, stock_anterior, stock_posterior,
    referencia_id, referencia_tipo, observaciones, organization_id,
    deposito_id
  ) VALUES (
    p_inventario_id, 'RESERVA', p_cantidad, v_stock, v_stock,
    p_orden_id, 'orden_servicio',
    'Repuesto reservado para orden de servicio',
    v_org_id,
    v_deposito_efectivo
  );

  RETURN json_build_object('success', true, 'id', v_repuesto_id);
END;
$function$;

-- ----------------------------------------------------------------------------
-- 3. agregar_servicio_orden
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS agregar_servicio_orden(TEXT, TEXT, TEXT, TEXT, INTEGER, NUMERIC, BOOLEAN);

CREATE OR REPLACE FUNCTION agregar_servicio_orden(
  p_orden_id TEXT,
  p_organization_id TEXT,
  p_servicio_id TEXT,
  p_nombre TEXT,
  p_cantidad INTEGER,
  p_precio_unitario NUMERIC,
  p_incluido_en_presupuesto BOOLEAN DEFAULT FALSE,
  p_moneda TEXT DEFAULT NULL,
  p_precio_origen NUMERIC DEFAULT NULL,
  p_tipo_cambio NUMERIC DEFAULT NULL,
  p_tipo_cambio_fuente TEXT DEFAULT NULL
)
RETURNS JSON AS $$
DECLARE
  v_suma_anterior NUMERIC;
  v_linea servicios_orden%ROWTYPE;
  v_sync JSON;
  v_error_tc JSON;
BEGIN
  -- Lock de la orden con el limite de tenant: los callers usan service_role.
  PERFORM 1 FROM ordenes_servicio
  WHERE id = p_orden_id AND organization_id = p_organization_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object('error', 'Orden no encontrada');
  END IF;

  IF p_moneda IS NOT NULL THEN
    IF p_precio_origen IS NULL OR p_precio_origen < 0 THEN
      RETURN json_build_object('error', 'Falta el precio en divisa', 'code', 'PRECIO_ORIGEN');
    END IF;
    v_error_tc := asegurar_tipo_cambio_orden(p_orden_id, p_tipo_cambio, p_tipo_cambio_fuente);
    IF v_error_tc IS NOT NULL THEN
      RETURN v_error_tc;
    END IF;
  END IF;

  v_suma_anterior := suma_lineas_orden(p_orden_id);

  -- RETURNING captura el valor PERSISTIDO: precio_unitario es DECIMAL(10,2).
  INSERT INTO servicios_orden (
    orden_id, servicio_id, nombre, cantidad, precio_unitario, incluido_en_presupuesto,
    moneda_origen, precio_origen, tipo_cambio
  )
  VALUES (
    p_orden_id, p_servicio_id, p_nombre, p_cantidad, p_precio_unitario, COALESCE(p_incluido_en_presupuesto, FALSE),
    p_moneda,
    CASE WHEN p_moneda IS NULL THEN NULL ELSE p_precio_origen END,
    CASE WHEN p_moneda IS NULL THEN NULL ELSE p_tipo_cambio END
  )
  RETURNING * INTO v_linea;

  v_sync := sincronizar_monto_lineas_orden(p_orden_id, v_suma_anterior);

  RETURN json_build_object(
    'success', true,
    'id', v_linea.id,
    'servicio_id', v_linea.servicio_id,
    'nombre', v_linea.nombre,
    'cantidad', v_linea.cantidad,
    'precio_unitario', v_linea.precio_unitario,
    'incluido_en_presupuesto', v_linea.incluido_en_presupuesto,
    'moneda_origen', v_linea.moneda_origen,
    'precio_origen', v_linea.precio_origen,
    'tipo_cambio', v_linea.tipo_cambio,
    'campoSincronizado', v_sync->'campoSincronizado',
    'montoActualizado', (v_sync->>'montoActualizado')::boolean,
    'costoFinalHuerfanoLimpiado', (v_sync->>'costoFinalHuerfanoLimpiado')::boolean,
    'costoFinalActualizado', (v_sync->>'costoFinalActualizado')::boolean,
    'sumaServicios', (SELECT COALESCE(SUM(cantidad * precio_unitario), 0) FROM servicios_orden WHERE orden_id = p_orden_id),
    'sumaLineas', (v_sync->>'sumaLineas')::numeric
  );
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION agregar_servicio_orden(TEXT, TEXT, TEXT, TEXT, INTEGER, NUMERIC, BOOLEAN, TEXT, NUMERIC, NUMERIC, TEXT) IS
  'Inserta una linea en servicios_orden (incluida o no en el presupuesto, en moneda local o en divisa con su foto de origen) y sincroniza el monto VIVO de la orden. Ver 303, 304, 420, 421 y 443.';

-- ----------------------------------------------------------------------------
-- 4. Repuesto manual con precio en divisa
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION agregar_repuesto_manual_divisa_orden(
  p_orden_id TEXT,
  p_organization_id TEXT,
  p_nombre TEXT,
  p_cantidad INTEGER,
  p_costo_local NUMERIC,
  p_precio_venta_local NUMERIC,
  p_incluido_en_presupuesto BOOLEAN,
  p_moneda TEXT,
  p_precio_origen NUMERIC,
  p_tipo_cambio NUMERIC,
  p_tipo_cambio_fuente TEXT
)
RETURNS JSON AS $$
DECLARE
  v_error_tc JSON;
  v_id TEXT;
BEGIN
  PERFORM 1 FROM ordenes_servicio
  WHERE id = p_orden_id AND organization_id = p_organization_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN json_build_object('error', 'Orden no encontrada');
  END IF;

  IF p_moneda IS NULL OR p_precio_origen IS NULL OR p_precio_origen < 0 THEN
    RETURN json_build_object('error', 'Falta el precio en divisa', 'code', 'PRECIO_ORIGEN');
  END IF;

  v_error_tc := asegurar_tipo_cambio_orden(p_orden_id, p_tipo_cambio, p_tipo_cambio_fuente);
  IF v_error_tc IS NOT NULL THEN
    RETURN v_error_tc;
  END IF;

  -- El trigger de repuestos_orden mueve el monto de la orden (420/421).
  INSERT INTO repuestos_orden (
    orden_id, nombre, cantidad, precio_unitario, precio_venta_unitario, incluido_en_presupuesto,
    moneda_origen, precio_origen, tipo_cambio
  )
  VALUES (
    p_orden_id, p_nombre, p_cantidad, COALESCE(p_costo_local, 0), p_precio_venta_local,
    COALESCE(p_incluido_en_presupuesto, FALSE),
    p_moneda, p_precio_origen, p_tipo_cambio
  )
  RETURNING id INTO v_id;

  RETURN json_build_object('success', true, 'id', v_id);
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION agregar_repuesto_manual_divisa_orden(TEXT, TEXT, TEXT, INTEGER, NUMERIC, NUMERIC, BOOLEAN, TEXT, NUMERIC, NUMERIC, TEXT) IS
  'Multimoneda S6 (443): repuesto manual con precio de venta en divisa. Fija o verifica la cotizacion de la orden con la orden bloqueada.';

-- ----------------------------------------------------------------------------
-- 5. Cambiar cotizacion (REQ-4.5)
--
-- p_lineas: [{ "tabla": "repuesto" | "servicio", "id": "...", "precio_local": 123.45 }]
-- con TODAS las lineas en divisa de la orden, recalculadas por la ruta desde
-- precio_origen. Si la orden tiene otras (alguien agrego una mientras tanto) o
-- la cotizacion ya no es p_tipo_cambio_anterior, responde un error y no toca nada.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION recotizar_orden(
  p_orden_id TEXT,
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
  v_orden ordenes_servicio%ROWTYPE;
  v_total_anterior NUMERIC;
  v_total_nuevo NUMERIC;
  v_suma_anterior NUMERIC;
  v_en_divisa INT;
  v_pedidas INT;
  v_validas INT;
  v_linea JSONB;
BEGIN
  SELECT * INTO v_orden
  FROM ordenes_servicio
  WHERE id = p_orden_id AND organization_id = p_organization_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN json_build_object('error', 'Orden no encontrada', 'code', 'NO_ENCONTRADA');
  END IF;

  IF v_orden.estado NOT IN ('RECIBIDO', 'EN_DIAGNOSTICO', 'PRESUPUESTADO', 'APROBADO', 'EN_REPARACION', 'ESPERANDO_REPUESTO', 'REPARADO') THEN
    RETURN json_build_object('error', 'La orden ya está cerrada: la cotización no se puede cambiar', 'code', 'ESTADO');
  END IF;

  v_total_anterior := COALESCE(v_orden.costo_final, v_orden.presupuesto);
  IF COALESCE(v_orden.total_cobrado, 0) > 0 AND COALESCE(v_orden.total_cobrado, 0) >= COALESCE(v_total_anterior, 0) THEN
    RETURN json_build_object('error', 'La orden ya está cobrada por completo', 'code', 'COBRADA');
  END IF;

  IF v_orden.tipo_cambio IS DISTINCT FROM p_tipo_cambio_anterior THEN
    RETURN json_build_object('error', 'La cotización de la orden cambió', 'code', 'COTIZACION_ORDEN', 'tipo_cambio', v_orden.tipo_cambio);
  END IF;

  IF p_tipo_cambio_nuevo IS NULL OR p_tipo_cambio_nuevo <= 0 THEN
    RETURN json_build_object('error', 'La cotización debe ser mayor a 0', 'code', 'COTIZACION_INVALIDA');
  END IF;
  IF p_modo NOT IN ('HOY', 'MANUAL') THEN
    RETURN json_build_object('error', 'Modo inválido', 'code', 'MODO');
  END IF;
  IF p_modo = 'MANUAL' AND length(btrim(COALESCE(p_motivo, ''), E' \t\r\n')) = 0 THEN
    RETURN json_build_object('error', 'Indicá el motivo de la cotización manual', 'code', 'MOTIVO');
  END IF;

  SELECT
    (SELECT count(*) FROM repuestos_orden WHERE orden_id = p_orden_id AND moneda_origen IS NOT NULL)
    + (SELECT count(*) FROM servicios_orden WHERE orden_id = p_orden_id AND moneda_origen IS NOT NULL)
  INTO v_en_divisa;

  v_pedidas := COALESCE(jsonb_array_length(p_lineas), 0);

  SELECT count(*) INTO v_validas
  FROM jsonb_array_elements(COALESCE(p_lineas, '[]'::jsonb)) l
  WHERE ((l->>'tabla') = 'repuesto' AND EXISTS (
            SELECT 1 FROM repuestos_orden r WHERE r.id = l->>'id' AND r.orden_id = p_orden_id AND r.moneda_origen IS NOT NULL))
     OR ((l->>'tabla') = 'servicio' AND EXISTS (
            SELECT 1 FROM servicios_orden s WHERE s.id = l->>'id' AND s.orden_id = p_orden_id AND s.moneda_origen IS NOT NULL));

  IF v_en_divisa = 0 THEN
    RETURN json_build_object('error', 'La orden no tiene líneas en divisa', 'code', 'SIN_LINEAS');
  END IF;
  IF v_validas <> v_en_divisa OR v_pedidas <> v_en_divisa THEN
    RETURN json_build_object('error', 'Las líneas de la orden cambiaron. Volvé a abrir el cambio de cotización.', 'code', 'LINEAS_CAMBIARON');
  END IF;

  -- Servicios: no tienen trigger; se sincroniza el monto a mano, como el alta.
  v_suma_anterior := suma_lineas_orden(p_orden_id);
  FOR v_linea IN SELECT * FROM jsonb_array_elements(p_lineas) WHERE value->>'tabla' = 'servicio' LOOP
    UPDATE servicios_orden
       SET precio_unitario = (v_linea->>'precio_local')::numeric,
           tipo_cambio = p_tipo_cambio_nuevo
     WHERE id = v_linea->>'id' AND orden_id = p_orden_id;
  END LOOP;
  PERFORM sincronizar_monto_lineas_orden(p_orden_id, v_suma_anterior);

  -- Repuestos: el trigger de la 421 mueve el monto por cada fila.
  FOR v_linea IN SELECT * FROM jsonb_array_elements(p_lineas) WHERE value->>'tabla' = 'repuesto' LOOP
    UPDATE repuestos_orden
       SET precio_venta_unitario = (v_linea->>'precio_local')::numeric,
           tipo_cambio = p_tipo_cambio_nuevo
     WHERE id = v_linea->>'id' AND orden_id = p_orden_id;
  END LOOP;

  UPDATE ordenes_servicio
     SET tipo_cambio = p_tipo_cambio_nuevo,
         tipo_cambio_fuente = p_tipo_cambio_fuente
   WHERE id = p_orden_id;

  SELECT COALESCE(costo_final, presupuesto) INTO v_total_nuevo FROM ordenes_servicio WHERE id = p_orden_id;

  INSERT INTO recotizaciones (
    organization_id, documento_tipo, documento_id, modo, tipo_cambio_anterior, tipo_cambio_nuevo,
    motivo, total_anterior, total_nuevo, lineas_afectadas, usuario_id
  ) VALUES (
    p_organization_id, 'ORDEN', p_orden_id, p_modo, p_tipo_cambio_anterior, p_tipo_cambio_nuevo,
    NULLIF(btrim(COALESCE(p_motivo, '')), ''), v_total_anterior, v_total_nuevo, v_en_divisa, p_usuario_id
  );

  -- Evento interno (no esta en EVENTOS_PUBLICOS del seguimiento).
  INSERT INTO orden_eventos (orden_id, organization_id, tipo, descripcion, metadata, created_by)
  VALUES (
    p_orden_id, p_organization_id, 'COTIZACION_CAMBIADA',
    format('Cotización cambiada de %s a %s', p_tipo_cambio_anterior, p_tipo_cambio_nuevo),
    jsonb_build_object(
      'modo', p_modo,
      'motivo', NULLIF(btrim(COALESCE(p_motivo, '')), ''),
      'tipoCambioAnterior', p_tipo_cambio_anterior,
      'tipoCambioNuevo', p_tipo_cambio_nuevo,
      'fuente', p_tipo_cambio_fuente,
      'totalAnterior', v_total_anterior,
      'totalNuevo', v_total_nuevo,
      'lineas', v_en_divisa
    ),
    p_usuario_id
  );

  RETURN json_build_object(
    'success', true,
    'tipoCambio', p_tipo_cambio_nuevo,
    'totalAnterior', v_total_anterior,
    'totalNuevo', v_total_nuevo,
    'lineas', v_en_divisa
  );
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION recotizar_orden(TEXT, TEXT, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, TEXT, JSONB) IS
  'Multimoneda S6 (443): Cambiar cotizacion de una orden. Recalcula las lineas en divisa con los precios que manda la ruta (desde precio_origen), sincroniza el monto, deja recotizaciones y un evento interno.';

-- ----------------------------------------------------------------------------
-- 6. Permisos: solo service_role (como la 429).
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
       AND p.proname IN ('asegurar_tipo_cambio_orden', 'add_repuesto_inventario', 'agregar_servicio_orden',
                         'agregar_repuesto_manual_divisa_orden', 'recotizar_orden')
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', v_fn.firma);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', v_fn.firma);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
