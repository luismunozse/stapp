-- ============================================================================
-- 433: los cortes de dia que quedaban en UTC dentro de SQL usan el dia de la
--      organizacion
-- ============================================================================
-- Auditoria 2026-12-09, seccion 4 "SQL": "cortes de dia y mes en UTC dentro de
-- SQL". CURRENT_DATE es el dia en UTC: en Argentina, de 21:00 a 24:00 ya es
-- "manana". La 427 dejo hoy_de_organizacion(p_org_id), que devuelve el dia
-- segun organizations.zona_horaria (032, default
-- 'America/Argentina/Buenos_Aires'), el mismo criterio que usa el lado TS
-- (lib/timezone.ts, PR #758). Esta migracion lo aplica a las tres funciones
-- vigentes que todavia cortaban el dia con CURRENT_DATE y cuyo resultado ve el
-- usuario:
--
--   1. marcar_lotes_vencidos(TEXT) (texto de la 424). Boton "marcar vencidos"
--      de inventario: con "fecha_vencimiento <= CURRENT_DATE", despues de las
--      21:00 marcaba VENCIDO (y descontaba stock) a los lotes que vencen
--      MANANA. Ahora compara con hoy_de_organizacion(p_organization_id).
--
--   2. registrar_entrada_series(...) (texto de la 175). La garantia de
--      proveedor de las series ingresadas despues de las 21:00 vencia un dia
--      tarde (CURRENT_DATE + dias). Ahora parte de hoy_de_organizacion.
--
--   3. crear_venta_atomica(...) (texto de la 412). La garantia de las series
--      vendidas despues de las 21:00 vencia un dia tarde. Aca el dia se calcula
--      en linea con la misma expresion de hoy_de_organizacion en vez de
--      llamarla: hoy_de_organizacion solo la ejecuta service_role (427) y esta
--      funcion no paso por el REVOKE de la 429, asi que no se le agrega una
--      dependencia de permisos nueva.
--
-- Cada funcion es el texto vigente copiado tal cual, con UNA linea cambiada.
-- Misma firma, mismo LANGUAGE, mismo SET search_path (solo
-- marcar_lotes_vencidos lo tenia), ninguna es SECURITY DEFINER. CREATE OR
-- REPLACE conserva los GRANT/REVOKE y los COMMENT; igual se repiten los de
-- marcar_lotes_vencidos (424) y registrar_entrada_series (429) para dejar el
-- estado explicito. crear_venta_atomica no cambia de permisos.
--
-- Requiere la 427 (hoy_de_organizacion). Sin BEGIN/COMMIT a proposito.
-- Un archivo por vez: node scripts/db-run.mjs supabase/migrations/433_...sql
-- (dry-run por defecto, --apply para confirmar). El codigo no cambia de
-- contrato: se puede aplicar antes o despues de mergear.
-- Rollback: supabase/migrations/rollback/433_rollback.sql.
--
-- Verificacion despues de aplicar (tiene que dar 0 filas):
--   SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
--    WHERE n.nspname = 'public'
--      AND p.proname IN ('marcar_lotes_vencidos','registrar_entrada_series','crear_venta_atomica')
--      AND p.prosrc ILIKE '%CURRENT_DATE%';
--
-- Revisado y dejado como esta a proposito (ver el PR):
--   - superadmin_ingresos_por_mes, superadmin_engagement_metricas (398) y
--     audit_log_stats (116): metricas de plataforma del superadmin, sin una
--     organizacion de referencia; la 398 eligio UTC a proposito y el TS que las
--     consume (app/api/superadmin/stats/*) arma los meses en UTC.
--   - update_ordenes_count (348) y reset_ordenes_mes_if_needed (166): contador
--     mensual del limite del plan (organization_usage.periodo_inicio,
--     TIMESTAMPTZ). Cambiar el corte desfasaria el reseteo con lo que ya esta
--     guardado y con lib/subscriptions.ts; es cupo interno, no un reporte.
--   - salida_serie (199): ninguna ruta ni funcion la llama (crear_venta_atomica
--     marca las series por su cuenta).
--   - analisis_abc_rotacion (172): EXTRACT(DAY FROM NOW() - ultima_venta) es un
--     intervalo, no un corte de dia.
--   - v_garantias (401): ya usa org.zona_horaria.
--   - Defaults de columna DATE DEFAULT CURRENT_DATE (caja_sesiones.fecha,
--     inventario_lotes/inventario_series.fecha_recepcion, engagement y
--     feature_usage): no son funciones; caja_sesiones.fecha la manda el TS con
--     el dia de la organizacion desde #758.
-- ----------------------------------------------------------------------------

SET LOCAL lock_timeout = '3s';

-- ----------------------------------------------------------------------------
-- 1. marcar_lotes_vencidos: texto de la 424; cambia el AND fecha_vencimiento <= ...
-- ----------------------------------------------------------------------------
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
  v_otros_lotes     INTEGER;
  v_descontar       INTEGER;
BEGIN
  IF p_organization_id IS NULL OR p_organization_id = '' THEN
    RAISE EXCEPTION 'marcar_lotes_vencidos: p_organization_id es obligatorio';
  END IF;

  FOR v_lote IN
    SELECT * FROM inventario_lotes
    WHERE organization_id = p_organization_id
      AND estado = 'ACTIVO'
      AND fecha_vencimiento IS NOT NULL
      AND fecha_vencimiento <= hoy_de_organizacion(p_organization_id)
    FOR UPDATE
  LOOP
    -- Solo descontar stock si todavía tenía cantidad
    IF v_lote.cantidad_actual > 0 THEN
      SELECT stock INTO v_stock_anterior FROM inventario
        WHERE id = v_lote.inventario_id
          AND organization_id = p_organization_id
        FOR UPDATE;
      v_stock_anterior := COALESCE(v_stock_anterior, 0);

      -- 424: cantidad_actual del lote solo baja con salidas por numero de
      -- serie; ventas, repuestos y ajustes no consumen lotes. Un lote ya
      -- vendido sigue figurando lleno, y descontarlo entero se llevaba el
      -- stock de los lotes vigentes. Se descuenta como mucho lo que no esta
      -- cubierto por los otros lotes ACTIVO del articulo.
      SELECT COALESCE(SUM(cantidad_actual), 0) INTO v_otros_lotes
      FROM inventario_lotes
      WHERE inventario_id = v_lote.inventario_id
        AND organization_id = p_organization_id
        AND estado = 'ACTIVO'
        AND id <> v_lote.id;

      v_descontar := LEAST(v_lote.cantidad_actual, GREATEST(v_stock_anterior - v_otros_lotes, 0));
      v_stock_posterior := v_stock_anterior - v_descontar;

      UPDATE inventario
        SET stock = v_stock_posterior, updated_at = NOW()
        WHERE id = v_lote.inventario_id
          AND organization_id = p_organization_id;

      IF v_lote.deposito_id IS NOT NULL AND v_descontar > 0 THEN
        UPDATE inventario_depositos
          SET stock = GREATEST(stock - v_descontar, 0),
              stock_reservado = LEAST(stock_reservado, GREATEST(stock - v_descontar, 0)),
              updated_at = NOW()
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
        v_lote.inventario_id, 'AJUSTE', -v_descontar,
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

REVOKE EXECUTE ON FUNCTION marcar_lotes_vencidos(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marcar_lotes_vencidos(TEXT) TO service_role;

-- ----------------------------------------------------------------------------
-- 2. registrar_entrada_series: texto de la 175; cambia v_garantia_vence
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION registrar_entrada_series(
  p_organization_id TEXT,
  p_user_id         TEXT,
  p_inventario_id   TEXT,
  p_numeros_serie   TEXT[],
  p_lote_id         TEXT DEFAULT NULL,
  p_costo_unitario  NUMERIC DEFAULT NULL,
  p_deposito_id     TEXT DEFAULT NULL,
  p_garantia_dias   INTEGER DEFAULT NULL
) RETURNS JSONB AS $$
DECLARE
  v_inv             inventario%ROWTYPE;
  v_normalizados    TEXT[];
  v_existentes      TEXT[];
  v_count           INTEGER;
  v_serie_ids       TEXT[] := ARRAY[]::TEXT[];
  v_stock_anterior  INTEGER;
  v_stock_posterior INTEGER;
  v_mov_id          TEXT;
  v_dep_id          TEXT;
  v_garantia_vence  DATE;
  v_new_id          TEXT;
  v_serie           TEXT;
BEGIN
  IF p_numeros_serie IS NULL OR array_length(p_numeros_serie, 1) IS NULL THEN
    RAISE EXCEPTION 'Lista de series vacía' USING ERRCODE = '22023';
  END IF;

  -- Normalizar (trim + filtrar vacíos + dedup en el array recibido)
  SELECT array_agg(DISTINCT s ORDER BY s)
    INTO v_normalizados
    FROM unnest(p_numeros_serie) AS s
    WHERE NULLIF(BTRIM(s), '') IS NOT NULL;

  IF v_normalizados IS NULL OR array_length(v_normalizados, 1) IS NULL THEN
    RAISE EXCEPTION 'Todas las series están vacías' USING ERRCODE = '22023';
  END IF;

  -- Re-normalizar con trim (DISTINCT en el array crudo no incluye el trim)
  SELECT array_agg(DISTINCT BTRIM(s))
    INTO v_normalizados
    FROM unnest(v_normalizados) AS s
    WHERE BTRIM(s) <> '';

  v_count := array_length(v_normalizados, 1);

  -- Lock item
  SELECT * INTO v_inv FROM inventario
    WHERE id = p_inventario_id
      AND organization_id = p_organization_id
      AND deleted_at IS NULL
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Item no encontrado' USING ERRCODE = 'P0002';
  END IF;

  IF NOT COALESCE(v_inv.trackea_series, false) THEN
    RAISE EXCEPTION 'El item no tiene tracking de series habilitado' USING ERRCODE = '22023';
  END IF;

  -- Validar lote si se pasa
  IF p_lote_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM inventario_lotes
      WHERE id = p_lote_id
        AND inventario_id = p_inventario_id
        AND organization_id = p_organization_id
    ) THEN
      RAISE EXCEPTION 'Lote inválido para este item' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  -- Detectar duplicados ya existentes en BD para el item
  SELECT array_agg(numero_serie ORDER BY numero_serie)
    INTO v_existentes
    FROM inventario_series
    WHERE inventario_id = p_inventario_id
      AND numero_serie = ANY (v_normalizados);

  IF v_existentes IS NOT NULL AND array_length(v_existentes, 1) > 0 THEN
    RAISE EXCEPTION 'Series duplicadas (ya existen): %', array_to_string(v_existentes, ', ')
      USING ERRCODE = '22023';
  END IF;

  -- Resolver depósito (default principal si NULL)
  v_dep_id := p_deposito_id;
  IF v_dep_id IS NULL THEN
    SELECT id INTO v_dep_id FROM depositos
      WHERE organization_id = p_organization_id
        AND deleted_at IS NULL
        AND principal = true
      LIMIT 1;
  END IF;

  IF p_garantia_dias IS NOT NULL AND p_garantia_dias > 0 THEN
    v_garantia_vence := hoy_de_organizacion(p_organization_id) + (p_garantia_dias || ' days')::INTERVAL;
  END IF;

  -- Insertar series una por una para acumular IDs en orden
  FOREACH v_serie IN ARRAY v_normalizados LOOP
    INSERT INTO inventario_series (
      inventario_id, numero_serie, lote_id, estado,
      fecha_garantia_vence, deposito_id, costo_unitario, organization_id
    ) VALUES (
      p_inventario_id, v_serie, p_lote_id, 'DISPONIBLE',
      v_garantia_vence, v_dep_id, p_costo_unitario, p_organization_id
    )
    RETURNING id INTO v_new_id;
    v_serie_ids := array_append(v_serie_ids, v_new_id);
  END LOOP;

  -- Actualizar stock total
  v_stock_anterior := COALESCE(v_inv.stock, 0);
  v_stock_posterior := v_stock_anterior + v_count;

  UPDATE inventario
    SET stock = v_stock_posterior,
        updated_at = NOW()
    WHERE id = p_inventario_id;

  IF v_dep_id IS NOT NULL THEN
    INSERT INTO inventario_depositos (inventario_id, deposito_id, stock, stock_reservado, organization_id)
    VALUES (p_inventario_id, v_dep_id, v_count, 0, p_organization_id)
    ON CONFLICT (inventario_id, deposito_id)
    DO UPDATE SET stock = inventario_depositos.stock + EXCLUDED.stock,
                  updated_at = NOW();
  END IF;

  -- Movimiento
  INSERT INTO movimientos_inventario (
    inventario_id, tipo, cantidad,
    stock_anterior, stock_posterior,
    deposito_id, referencia_tipo,
    lote_id, serie_ids, usuario_id, organization_id, observaciones
  ) VALUES (
    p_inventario_id, 'ENTRADA', v_count,
    v_stock_anterior, v_stock_posterior,
    v_dep_id, 'ENTRADA_SERIES',
    p_lote_id, v_serie_ids, p_user_id, p_organization_id,
    format('Entrada de %s serie(s)', v_count)
  )
  RETURNING id INTO v_mov_id;

  RETURN jsonb_build_object(
    'success', true,
    'cantidad', v_count,
    'serieIds', v_serie_ids,
    'movimientoId', v_mov_id,
    'stockPosterior', v_stock_posterior
  );
END;
$$ LANGUAGE plpgsql;

REVOKE EXECUTE ON FUNCTION registrar_entrada_series(TEXT, TEXT, TEXT, TEXT[], TEXT, NUMERIC, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION registrar_entrada_series(TEXT, TEXT, TEXT, TEXT[], TEXT, NUMERIC, TEXT, INTEGER) TO service_role;

-- ----------------------------------------------------------------------------
-- 3. crear_venta_atomica: texto de la 412; cambia fecha_garantia_vence de las series
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crear_venta_atomica(p_org_id text, p_vendedor_id text, p_cliente_id text, p_cliente_nombre text, p_cliente_telefono text, p_subtotal numeric, p_descuento numeric, p_tipo_descuento text, p_porcentaje_descuento numeric, p_total numeric, p_metodo_pago text, p_observaciones text, p_numero_referencia text, p_cuotas integer, p_recargo_porcentaje numeric, p_monto_original numeric, p_items jsonb, p_pagos jsonb DEFAULT NULL::jsonb, p_idempotency_key text DEFAULT NULL::text, p_deposito_id text DEFAULT NULL::text, p_sucursal_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_venta_id TEXT;
  v_numero_venta INTEGER;
  v_item JSONB;
  v_pago JSONB;
  v_item_id TEXT;
  v_inv_stock INTEGER;
  v_inv_nombre TEXT;
  v_inv_costo DECIMAL;
  v_garantia_numero TEXT;
  v_garantias JSONB := '[]'::JSONB;
  v_items_ids JSONB := '[]'::JSONB;
  v_metodo metodo_pago_venta;
  v_total_pagos DECIMAL := 0;
  v_monto_abonado DECIMAL;
  v_estado_pago TEXT;
  v_cc_result JSONB;
  v_total_costo_mercaderia DECIMAL := 0;
  v_inv_id TEXT;
  v_req_total INTEGER;
  v_rows INTEGER;
  v_trackea_series BOOLEAN;
  v_serie_ids_in JSONB;
  v_serie_ids_out TEXT[];
  v_dias_garantia INTEGER;
  v_deposito_efectivo TEXT;
  -- Fase 5: deposito a usar cuando no se pasa uno explicito = principal de la sucursal
  v_dep_objetivo TEXT;
  -- 332: costo financiero de cada pago
  v_cf_pct DECIMAL;
  -- 412: foto de origen de las lineas en divisa (una moneda y una cotizacion por venta)
  v_moneda_origen TEXT;
  v_tc DECIMAL;
  v_tc_fuente TEXT;
  v_inv_moneda TEXT;
BEGIN
  v_metodo := p_metodo_pago::metodo_pago_venta;

  -- 332: el cliente tiene que ser de la organizacion. Sin esto se podia cargar
  -- la deuda de una venta (o descontar saldo a favor) a un cliente de otra.
  IF NULLIF(p_cliente_id, '') IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM clientes WHERE id = p_cliente_id AND organization_id = p_org_id
  ) THEN
    RAISE EXCEPTION 'Cliente no encontrado';
  END IF;

  -- 332: "saldo a favor" (CUENTA_CORRIENTE) sin cliente quedaba cobrado sin
  -- descontar nada de ningun lado.
  IF NULLIF(p_cliente_id, '') IS NULL AND (
       (p_pagos IS NOT NULL AND EXISTS (
          SELECT 1 FROM jsonb_array_elements(p_pagos) AS p WHERE p->>'metodo' = 'CUENTA_CORRIENTE'))
    OR (p_pagos IS NULL AND p_metodo_pago = 'CUENTA_CORRIENTE')
  ) THEN
    RAISE EXCEPTION 'Para cobrar con saldo a favor la venta tiene que tener un cliente';
  END IF;

  -- 412: las lineas en divisa (las que traen monedaOrigen) de una venta comparten
  -- moneda y cotizacion, y la cotizacion es > 0. La primera fija v_tc / v_tc_fuente,
  -- que van a la cabecera; sin lineas en divisa quedan NULL. Las lineas locales no
  -- se miran.
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    CONTINUE WHEN NULLIF(v_item->>'monedaOrigen', '') IS NULL;
    IF v_moneda_origen IS NULL THEN
      v_moneda_origen := v_item->>'monedaOrigen';
      v_tc := NULLIF(v_item->>'tipoCambio', '')::DECIMAL;
      v_tc_fuente := NULLIF(v_item->>'tipoCambioFuente', '');
      IF v_tc IS NULL OR v_tc <= 0 THEN
        RAISE EXCEPTION 'TIPO_CAMBIO_MIXTO' USING ERRCODE = '22023';
      END IF;
    ELSIF (v_item->>'monedaOrigen') IS DISTINCT FROM v_moneda_origen
       OR NULLIF(v_item->>'tipoCambio', '')::DECIMAL IS DISTINCT FROM v_tc THEN
      RAISE EXCEPTION 'TIPO_CAMBIO_MIXTO' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  -- Resolver el deposito objetivo: explicito, o el principal de la sucursal.
  v_dep_objetivo := COALESCE(p_deposito_id, get_deposito_de_sucursal(p_sucursal_id));

  SELECT get_next_sale_number(p_org_id) INTO v_numero_venta;

  FOR v_inv_id, v_req_total IN
    SELECT (it->>'inventarioId'),
           SUM((it->>'cantidad')::INTEGER)
    FROM jsonb_array_elements(p_items) AS it
    WHERE (it->>'inventarioId') IS NOT NULL AND (it->>'inventarioId') != ''
    GROUP BY (it->>'inventarioId')
  LOOP
    -- 406: lo vendible es stock - stock_reservado. La reserva la toman las
    -- cotizaciones aprobadas, el catalogo publico y los repuestos de ordenes;
    -- vender por encima dejaba esas reservas sin mercaderia que las respalde.
    SELECT stock - GREATEST(COALESCE(stock_reservado, 0), 0), nombre
      INTO v_inv_stock, v_inv_nombre
    FROM inventario
    WHERE id = v_inv_id
      AND organization_id = p_org_id
    FOR UPDATE;

    IF v_inv_stock IS NULL THEN
      RAISE EXCEPTION 'Producto no encontrado: %', v_inv_id;
    END IF;

    IF v_inv_stock < v_req_total THEN
      RAISE EXCEPTION 'Stock insuficiente para "%". Disponible: %, solicitado: %',
        v_inv_nombre, v_inv_stock, v_req_total
        USING ERRCODE = 'P0003';
    END IF;
  END LOOP;

  IF p_pagos IS NOT NULL AND jsonb_array_length(p_pagos) > 0 THEN
    SELECT COALESCE(SUM((p->>'monto')::DECIMAL), 0) INTO v_total_pagos
    FROM jsonb_array_elements(p_pagos) AS p;
    v_monto_abonado := v_total_pagos;
  ELSIF p_pagos IS NOT NULL THEN
    v_monto_abonado := 0;
  ELSE
    v_monto_abonado := p_total;
  END IF;

  IF v_monto_abonado >= p_total THEN
    v_estado_pago := 'PAGADO';
  ELSIF v_monto_abonado > 0 THEN
    v_estado_pago := 'PAGADO_PARCIAL';
  ELSE
    v_estado_pago := 'PENDIENTE';
  END IF;

  INSERT INTO ventas (
    numero_venta, cliente_id, cliente_nombre, cliente_telefono,
    vendedor_id, subtotal, descuento, tipo_descuento, porcentaje_descuento,
    total, metodo_pago, monto_abonado, estado_pago, observaciones, organization_id,
    idempotency_key, sucursal_id, tipo_cambio, tipo_cambio_fuente
  ) VALUES (
    v_numero_venta,
    NULLIF(p_cliente_id, ''),
    p_cliente_nombre,
    NULLIF(p_cliente_telefono, ''),
    p_vendedor_id,
    p_subtotal,
    p_descuento,
    COALESCE(p_tipo_descuento, 'MONTO'),
    COALESCE(p_porcentaje_descuento, 0),
    p_total,
    v_metodo,
    v_monto_abonado,
    v_estado_pago,
    NULLIF(p_observaciones, ''),
    p_org_id,
    NULLIF(p_idempotency_key, ''),
    p_sucursal_id,
    v_tc,
    v_tc_fuente
  ) RETURNING id INTO v_venta_id;

  IF p_pagos IS NOT NULL AND jsonb_array_length(p_pagos) > 0 THEN
    FOR v_pago IN SELECT * FROM jsonb_array_elements(p_pagos)
    LOOP
      IF (v_pago->>'metodo') = 'CUENTA_CORRIENTE' AND p_cliente_id IS NOT NULL AND p_cliente_id != '' THEN
        SELECT usar_cuenta_corriente(
          p_org_id,
          p_cliente_id,
          (v_pago->>'monto')::DECIMAL,
          'VENTA',
          v_venta_id,
          p_vendedor_id,
          p_sucursal_id
        ) INTO v_cc_result;
      END IF;

      -- 332: costo de la terminal (lo que absorbe el comercio). El POS lo pide
      -- en el cobro pero no se guardaba: la rentabilidad lo ignoraba.
      v_cf_pct := NULLIF((v_pago->>'costoFinanciero')::DECIMAL, 0);

      INSERT INTO pagos_venta (
        venta_id, monto, metodo_pago, numero_referencia, cuotas, recargo_porcentaje, monto_original,
        costo_financiero_porcentaje, costo_financiero_monto
      )
      VALUES (
        v_venta_id,
        (v_pago->>'monto')::DECIMAL,
        (v_pago->>'metodo')::metodo_pago_venta,
        NULLIF(v_pago->>'referencia', ''),
        (v_pago->>'cuotas')::INTEGER,
        (v_pago->>'recargo')::DECIMAL,
        (v_pago->>'montoOriginal')::DECIMAL,
        v_cf_pct,
        CASE WHEN v_cf_pct > 0 THEN ROUND((v_pago->>'monto')::DECIMAL * v_cf_pct / 100.0, 2) END
      );
    END LOOP;
  ELSIF p_pagos IS NULL THEN
    INSERT INTO pagos_venta (venta_id, monto, metodo_pago, numero_referencia, cuotas, recargo_porcentaje, monto_original)
    VALUES (
      v_venta_id,
      p_total,
      v_metodo,
      NULLIF(p_numero_referencia, ''),
      p_cuotas,
      p_recargo_porcentaje,
      p_monto_original
    );
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_inv_costo := NULL;
    v_inv_moneda := NULL;
    IF NULLIF(v_item->>'monedaOrigen', '') IS NOT NULL THEN
      -- 412: linea en divisa. El costo llega ya convertido a moneda local con la
      -- misma cotizacion (costoUnitario, puede faltar); precio_compra del
      -- inventario esta en divisa y no se usa.
      v_inv_costo := NULLIF(v_item->>'costoUnitario', '')::DECIMAL;
    ELSE
      IF (v_item->>'inventarioId') IS NOT NULL AND (v_item->>'inventarioId') != '' THEN
        SELECT precio_compra, moneda INTO v_inv_costo, v_inv_moneda
        FROM inventario
        WHERE id = (v_item->>'inventarioId');
      END IF;

      -- 412: un producto cargado en divisa vendido sin foto de origen no tiene
      -- costo local conocido: NULL, nunca el precio_compra crudo ni el costo del item.
      IF v_inv_moneda IS NOT NULL THEN
        v_inv_costo := NULL;
      ELSIF v_inv_costo IS NULL AND (v_item ? 'costo') AND (v_item->>'costo') IS NOT NULL THEN
        v_inv_costo := (v_item->>'costo')::DECIMAL;
      END IF;
    END IF;

    INSERT INTO items_venta (
      venta_id, inventario_id, descripcion, cantidad, precio_unitario, subtotal,
      dias_garantia, descuento, tipo_descuento, porcentaje_descuento,
      costo_unitario_snapshot, moneda_origen, precio_origen, tipo_cambio
    ) VALUES (
      v_venta_id,
      NULLIF(v_item->>'inventarioId', ''),
      v_item->>'descripcion',
      (v_item->>'cantidad')::INTEGER,
      (v_item->>'precioUnitario')::DECIMAL,
      (v_item->>'cantidad')::INTEGER * (v_item->>'precioUnitario')::DECIMAL,
      COALESCE((v_item->>'diasGarantia')::INTEGER, 0),
      COALESCE((v_item->>'descuento')::DECIMAL, 0),
      COALESCE(v_item->>'tipoDescuento', 'MONTO'),
      COALESCE((v_item->>'porcentajeDescuento')::DECIMAL, 0),
      v_inv_costo,
      -- 412: foto de origen, solo en lineas en divisa (validadas arriba)
      NULLIF(v_item->>'monedaOrigen', ''),
      CASE WHEN NULLIF(v_item->>'monedaOrigen', '') IS NOT NULL
           THEN NULLIF(v_item->>'precioOrigen', '')::DECIMAL END,
      CASE WHEN NULLIF(v_item->>'monedaOrigen', '') IS NOT NULL THEN v_tc END
    ) RETURNING id INTO v_item_id;

    v_items_ids := v_items_ids || to_jsonb(v_item_id);

    IF v_inv_costo IS NOT NULL THEN
      v_total_costo_mercaderia := v_total_costo_mercaderia + (v_inv_costo * (v_item->>'cantidad')::INTEGER);
    END IF;

    IF (v_item->>'inventarioId') IS NOT NULL AND (v_item->>'inventarioId') != '' THEN
      INSERT INTO movimientos_inventario (
        inventario_id, tipo, cantidad, stock_anterior, stock_posterior,
        referencia_id, referencia_tipo, usuario_id, organization_id,
        deposito_id
      )
      SELECT
        (v_item->>'inventarioId'),
        'VENTA',
        -(v_item->>'cantidad')::INTEGER,
        stock,
        stock - (v_item->>'cantidad')::INTEGER,
        v_venta_id,
        'VENTA',
        p_vendedor_id,
        p_org_id,
        NULL
      FROM inventario WHERE id = (v_item->>'inventarioId');

      UPDATE inventario
      SET stock = stock - (v_item->>'cantidad')::INTEGER
      WHERE id = (v_item->>'inventarioId')
        AND stock >= (v_item->>'cantidad')::INTEGER;

      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows = 0 THEN
        RAISE EXCEPTION 'Stock insuficiente al descontar item "%"', v_item->>'descripcion'
          USING ERRCODE = 'P0003';
      END IF;

      -- Fase 5: usar el deposito objetivo resuelto (explicito o principal de sucursal).
      v_deposito_efectivo := descontar_stock_deposito(
        (v_item->>'inventarioId'), p_org_id, v_dep_objetivo,
        (v_item->>'cantidad')::INTEGER,
        p_deposito_id IS NOT NULL);

      UPDATE movimientos_inventario
      SET deposito_id = v_deposito_efectivo
      WHERE referencia_id = v_venta_id
        AND inventario_id = (v_item->>'inventarioId')
        AND tipo = 'VENTA'
        AND deposito_id IS NULL;
    END IF;

    IF (v_item->>'inventarioId') IS NOT NULL AND (v_item->>'inventarioId') != '' THEN
      SELECT trackea_series INTO v_trackea_series
      FROM inventario WHERE id = (v_item->>'inventarioId');

      IF COALESCE(v_trackea_series, false) THEN
        v_dias_garantia := COALESCE((v_item->>'diasGarantia')::INTEGER, 0);
        v_serie_ids_in := v_item->'serieIds';
        v_serie_ids_out := ARRAY[]::TEXT[];

        IF v_serie_ids_in IS NOT NULL AND jsonb_typeof(v_serie_ids_in) = 'array'
           AND jsonb_array_length(v_serie_ids_in) > 0 THEN
          IF jsonb_array_length(v_serie_ids_in) <> (v_item->>'cantidad')::INTEGER THEN
            RAISE EXCEPTION 'Cantidad de series (%) no coincide con cantidad del item "%" (%)',
              jsonb_array_length(v_serie_ids_in), v_item->>'descripcion', v_item->>'cantidad'
              USING ERRCODE = '22023';
          END IF;

          SELECT array_agg(s.id) INTO v_serie_ids_out
          FROM inventario_series s
          WHERE s.id IN (SELECT jsonb_array_elements_text(v_serie_ids_in))
            AND s.inventario_id = (v_item->>'inventarioId')
            AND s.organization_id = p_org_id
            AND s.estado = 'DISPONIBLE'
          FOR UPDATE;

          IF v_serie_ids_out IS NULL
             OR array_length(v_serie_ids_out, 1) <> (v_item->>'cantidad')::INTEGER THEN
            RAISE EXCEPTION 'Series seleccionadas invalidas o no disponibles para "%"',
              v_item->>'descripcion'
              USING ERRCODE = 'P0003';
          END IF;
        ELSE
          SELECT array_agg(s.id) INTO v_serie_ids_out
          FROM (
            SELECT id FROM inventario_series
            WHERE inventario_id = (v_item->>'inventarioId')
              AND organization_id = p_org_id
              AND estado = 'DISPONIBLE'
            ORDER BY created_at ASC
            LIMIT (v_item->>'cantidad')::INTEGER
            FOR UPDATE
          ) s;

          IF v_serie_ids_out IS NULL
             OR array_length(v_serie_ids_out, 1) <> (v_item->>'cantidad')::INTEGER THEN
            RAISE EXCEPTION 'Producto serializado "%" sin series suficientes disponibles (necesita %)',
              v_item->>'descripcion', v_item->>'cantidad'
              USING ERRCODE = 'P0003';
          END IF;
        END IF;

        UPDATE inventario_series
          SET estado = CASE WHEN v_dias_garantia > 0 THEN 'GARANTIA_ACTIVA' ELSE 'VENDIDO' END,
              venta_id = v_venta_id,
              cliente_id = NULLIF(p_cliente_id, ''),
              fecha_venta = NOW(),
              fecha_garantia_vence = CASE
                WHEN v_dias_garantia > 0 THEN (NOW() AT TIME ZONE COALESCE(
                  (SELECT o.zona_horaria FROM organizations o WHERE o.id = p_org_id),
                  'America/Argentina/Buenos_Aires'))::DATE + v_dias_garantia
                ELSE fecha_garantia_vence END,
              updated_at = NOW()
          WHERE id = ANY(v_serie_ids_out);

        UPDATE movimientos_inventario
          SET serie_ids = v_serie_ids_out
          WHERE referencia_id = v_venta_id
            AND inventario_id = (v_item->>'inventarioId')
            AND tipo = 'VENTA';
      END IF;
    END IF;

    IF COALESCE((v_item->>'diasGarantia')::INTEGER, 0) > 0 THEN
      SELECT get_next_warranty_sale_number(p_org_id) INTO v_garantia_numero;

      INSERT INTO garantias_venta (
        venta_id, item_venta_id, numero_garantia, dias_validez,
        fecha_inicio, fecha_vencimiento, organization_id
      ) VALUES (
        v_venta_id, v_item_id, v_garantia_numero,
        (v_item->>'diasGarantia')::INTEGER,
        NOW(),
        NOW() + ((v_item->>'diasGarantia')::INTEGER || ' days')::INTERVAL,
        p_org_id
      );

      v_garantias := v_garantias || jsonb_build_object(
        'numero', v_garantia_numero,
        'itemId', v_item_id,
        'diasValidez', (v_item->>'diasGarantia')::INTEGER
      );
    END IF;
  END LOOP;

  -- NOTA: el egreso automático de COGS en movimientos_caja se eliminó en la mig 230.
  -- Era un asiento contable, no efectivo real, y contaminaba el arqueo de caja.
  -- El costo de mercadería sigue disponible vía items_venta.costo_unitario_snapshot,
  -- que es lo que consumen los reportes de rentabilidad.

  -- Saldo pendiente -> deuda en cuenta corriente del cliente
  IF p_cliente_id IS NOT NULL AND p_cliente_id != '' AND (p_total - v_monto_abonado) > 0 THEN
    PERFORM cargar_deuda_cuenta_corriente(
      p_org_id, p_cliente_id, (p_total - v_monto_abonado),
      'VENTA', v_venta_id, p_vendedor_id, p_sucursal_id);
  END IF;

  RETURN jsonb_build_object(
    'ventaId', v_venta_id,
    'numeroVenta', v_numero_venta,
    'garantias', v_garantias,
    'items', v_items_ids
  );
END;
$function$
;
