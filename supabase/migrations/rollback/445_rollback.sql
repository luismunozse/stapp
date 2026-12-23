-- Rollback de reclamos_venta_resolver (445): saca las funciones que resuelven
-- un reclamo de venta, vuelve registrar_devolucion_nucleo a la 330, los
-- triggers de reclamos a la 401 y v_garantias a la 444, y borra las columnas.
--
-- Revertir el deploy ANTES de correr este rollback: la app de la tanda B lee y
-- escribe las columnas nuevas. Si la 446 está aplicada, revertila primero.
-- OJO: no deshace los cambios ni los reintegros ya hechos (stock, devoluciones,
-- caja): solo se pierde el vínculo con el reclamo, que queda RESUELTO con su texto.

SET LOCAL lock_timeout = '3s';

DROP FUNCTION IF EXISTS public.resolver_reclamo_venta_cambio(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.resolver_reclamo_venta_reintegro(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.tomar_reclamo_venta(TEXT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.reclamos_garantia_normalizar()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  -- La organización es la de la garantía, siempre: lo que mande quien inserta
  -- no cuenta. Sin garantía queda NULL y el NOT NULL rechaza la fila.
  IF NEW.garantia_id IS NOT NULL THEN
    SELECT g.organization_id INTO NEW.organization_id FROM garantias g WHERE g.id = NEW.garantia_id;
  ELSE
    SELECT gv.organization_id INTO NEW.organization_id FROM garantias_venta gv WHERE gv.id = NEW.garantia_venta_id;
  END IF;

  -- orden_reingreso_id es la fuente; orden_reparacion_id, su espejo (381 y el
  -- código viejo leen o escriben la vieja).
  IF TG_OP = 'INSERT' THEN
    IF NEW.orden_reingreso_id IS NULL AND NEW.orden_reparacion_id IS NOT NULL THEN
      SELECT o.id INTO NEW.orden_reingreso_id FROM ordenes_servicio o WHERE o.id = NEW.orden_reparacion_id;
    END IF;
    NEW.orden_reparacion_id := COALESCE(NEW.orden_reingreso_id, NEW.orden_reparacion_id);
  ELSE
    IF NEW.orden_reingreso_id IS DISTINCT FROM OLD.orden_reingreso_id THEN
      NEW.orden_reparacion_id := NEW.orden_reingreso_id;
    ELSIF NEW.orden_reparacion_id IS DISTINCT FROM OLD.orden_reparacion_id THEN
      SELECT o.id INTO NEW.orden_reingreso_id FROM ordenes_servicio o WHERE o.id = NEW.orden_reparacion_id;
    END IF;
    NEW.updated_at := NOW();
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.reclamos_garantia_sincronizar_garantia()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_garantia_id TEXT;
  v_garantia_venta_id TEXT;
  v_abierto BOOLEAN;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_garantia_id := OLD.garantia_id;
    v_garantia_venta_id := OLD.garantia_venta_id;
  ELSE
    v_garantia_id := NEW.garantia_id;
    v_garantia_venta_id := NEW.garantia_venta_id;
  END IF;

  IF v_garantia_id IS NOT NULL THEN
    v_abierto := EXISTS (SELECT 1 FROM reclamos_garantia r
                          WHERE r.garantia_id = v_garantia_id
                            AND r.estado IN ('PENDIENTE', 'EN_REVISION', 'ACEPTADO'));
    IF v_abierto THEN
      UPDATE garantias SET estado = 'RECLAMADA'
       WHERE id = v_garantia_id AND estado IN ('ACTIVA', 'VENCIDA');
    ELSE
      UPDATE garantias
         SET estado = CASE WHEN fecha_vencimiento < NOW() THEN 'VENCIDA'::estado_garantia
                           ELSE 'ACTIVA'::estado_garantia END
       WHERE id = v_garantia_id AND estado = 'RECLAMADA';
    END IF;
  ELSIF v_garantia_venta_id IS NOT NULL THEN
    v_abierto := EXISTS (SELECT 1 FROM reclamos_garantia r
                          WHERE r.garantia_venta_id = v_garantia_venta_id
                            AND r.estado IN ('PENDIENTE', 'EN_REVISION', 'ACEPTADO'));
    IF v_abierto THEN
      UPDATE garantias_venta SET estado = 'RECLAMADA'
       WHERE id = v_garantia_venta_id AND estado::TEXT IN ('ACTIVA', 'VENCIDA');
    ELSE
      UPDATE garantias_venta SET estado = 'ACTIVA'
       WHERE id = v_garantia_venta_id AND estado::TEXT = 'RECLAMADA';
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.registrar_devolucion_nucleo(
  p_org_id              TEXT,
  p_venta_id            TEXT,
  p_user_id             TEXT,
  p_numero_devolucion   TEXT,
  p_motivo              TEXT,
  p_observaciones       TEXT,
  p_metodo_reembolso    TEXT,
  p_reembolso_referencia TEXT,
  p_items               JSONB,
  p_idempotency_key     TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
AS $function$
DECLARE
  v_venta               ventas%ROWTYPE;
  v_dev_id              TEXT;
  v_tipo                TEXT;
  v_monto_devolucion    DECIMAL := 0;
  v_item_original       RECORD;
  v_already_returned    INTEGER;
  v_max_returnable      INTEGER;
  v_unit_net            DECIMAL;
  elem                  JSONB;
  -- For tipo computation
  v_iv                  RECORD;
  v_total_returned_after INTEGER;
  v_all_fully_returned  BOOLEAN;
  v_new_in_batch        INTEGER;
  -- Refund math (net proportional to venta.total)
  v_neto_total          DECIMAL := 0;
  v_neto_devuelto       DECIMAL := 0;
  v_prior_refunded      DECIMAL := 0;
  v_remaining           DECIMAL := 0;
  v_paid_unit           DECIMAL;
  -- Warranty retirement (Step 6 / 6b)
  v_line_sold           INTEGER;
  v_line_returned       INTEGER;
  v_line_warranty_days  INTEGER;
  -- 330: saldo pendiente, metodo normalizado, idempotencia
  v_existente           devoluciones_venta%ROWTYPE;
  v_inv_id              TEXT;
  v_metodo              TEXT;
  v_aplicado_prev       DECIMAL := 0;
  v_pendiente           DECIMAL := 0;
  v_aplicado            DECIMAL := 0;
  v_reembolso           DECIMAL := 0;
  v_cobertura           DECIMAL := 0;
BEGIN
  -- ----------------------------------------------------------------
  -- Step 1: Lock the sale row to serialize concurrent returns (H-1)
  -- ----------------------------------------------------------------
  SELECT * INTO v_venta
  FROM ventas
  WHERE id = p_venta_id AND organization_id = p_org_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Venta no encontrada';
  END IF;

  -- 330: reintento del mismo pedido (doble click, red). El FOR UPDATE de arriba
  -- serializa los dos: el segundo llega aca cuando el primero ya commiteo.
  IF NULLIF(p_idempotency_key, '') IS NOT NULL THEN
    SELECT * INTO v_existente
    FROM devoluciones_venta
    WHERE organization_id = p_org_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      RETURN jsonb_build_object(
        'id', v_existente.id, 'tipo', v_existente.tipo,
        'montoDevolucion', v_existente.monto_devolucion,
        'montoAplicadoDeuda', v_existente.monto_aplicado_deuda,
        'montoReembolso', v_existente.monto_devolucion - v_existente.monto_aplicado_deuda,
        'replayed', true
      );
    END IF;
  END IF;

  -- 330: "credito en tienda" es saldo a favor en la cuenta del cliente. Antes
  -- no movia nada: el cliente se iba con un credito que no quedaba registrado.
  v_metodo := NULLIF(p_metodo_reembolso, '');
  IF v_metodo = 'CREDITO_TIENDA' THEN
    v_metodo := 'CUENTA_CORRIENTE';
  END IF;

  IF v_venta.estado::text <> 'COMPLETADA' THEN
    RAISE EXCEPTION 'Solo se pueden crear devoluciones para ventas completadas';
  END IF;

  -- ----------------------------------------------------------------
  -- Step 2: Validate each item UNDER the lock
  -- ----------------------------------------------------------------
  FOR elem IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    SELECT cantidad, precio_unitario, descripcion
    INTO v_item_original
    FROM items_venta
    WHERE id = elem->>'itemVentaId' AND venta_id = p_venta_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Item de venta no encontrado: %', elem->>'itemVentaId';
    END IF;

    SELECT COALESCE(SUM(id2.cantidad), 0)
    INTO v_already_returned
    FROM items_devolucion id2
    JOIN devoluciones_venta dv ON dv.id = id2.devolucion_id
    WHERE dv.venta_id = p_venta_id
      AND id2.item_venta_id = elem->>'itemVentaId';

    v_max_returnable := v_item_original.cantidad - v_already_returned;

    IF (elem->>'cantidad')::integer > v_max_returnable THEN
      RAISE EXCEPTION 'La cantidad a devolver excede lo permitido para "%". Maximo: %',
        v_item_original.descripcion, v_max_returnable;
    END IF;
  END LOOP;

  -- ----------------------------------------------------------------
  -- Step 3: Compute tipo (TOTAL/PARCIAL) and monto_devolucion (NETO)
  -- ----------------------------------------------------------------
  -- Neto total de la venta = Σ (bruto de línea − descuento de línea).
  SELECT COALESCE(SUM(
           (iv.cantidad * iv.precio_unitario)
           - CASE
               WHEN iv.tipo_descuento = 'PORCENTAJE'
                 THEN (iv.cantidad * iv.precio_unitario) * COALESCE(iv.porcentaje_descuento, 0) / 100.0
               ELSE LEAST(COALESCE(iv.descuento, 0), iv.cantidad * iv.precio_unitario)
             END
         ), 0)
  INTO v_neto_total
  FROM items_venta iv
  WHERE iv.venta_id = p_venta_id;

  -- Neto de las unidades devueltas en este batch.
  FOR elem IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_unit_net := devolucion_unit_net(elem->>'itemVentaId', p_venta_id);
    v_neto_devuelto := v_neto_devuelto + v_unit_net * (elem->>'cantidad')::integer;
  END LOOP;

  -- Tipo: check if ALL items_venta will be fully returned after this batch
  v_all_fully_returned := TRUE;
  FOR v_iv IN SELECT id, cantidad FROM items_venta WHERE venta_id = p_venta_id
  LOOP
    SELECT COALESCE(SUM(id3.cantidad), 0)
    INTO v_already_returned
    FROM items_devolucion id3
    JOIN devoluciones_venta dv3 ON dv3.id = id3.devolucion_id
    WHERE dv3.venta_id = p_venta_id
      AND id3.item_venta_id = v_iv.id;

    SELECT COALESCE((elem2->>'cantidad')::integer, 0)
    INTO v_new_in_batch
    FROM (
      SELECT elem2 FROM jsonb_array_elements(p_items) AS elem2
      WHERE elem2->>'itemVentaId' = v_iv.id
      LIMIT 1
    ) sub;

    v_total_returned_after := v_already_returned + COALESCE(v_new_in_batch, 0);

    IF v_total_returned_after < v_iv.cantidad THEN
      v_all_fully_returned := FALSE;
      EXIT;
    END IF;
  END LOOP;

  v_tipo := CASE WHEN v_all_fully_returned THEN 'TOTAL' ELSE 'PARCIAL' END;

  -- Reembolso = porción proporcional de venta.total (pliega global + IVA), con
  -- cap contra lo ya devuelto y true-up exacto en la devolución TOTAL, de modo
  -- que la suma de reembolsos de una venta nunca supere venta.total.
  SELECT COALESCE(SUM(monto_devolucion), 0) INTO v_prior_refunded
  FROM devoluciones_venta WHERE venta_id = p_venta_id;

  v_remaining := GREATEST(ROUND(COALESCE(v_venta.total, 0) - v_prior_refunded, 2), 0);

  IF v_tipo = 'TOTAL' THEN
    v_monto_devolucion := v_remaining;
  ELSIF v_neto_total > 0 THEN
    v_monto_devolucion := LEAST(
      ROUND(COALESCE(v_venta.total, 0) * v_neto_devuelto / v_neto_total, 2),
      v_remaining
    );
  ELSE
    v_monto_devolucion := 0;
  END IF;

  -- 330: lo que el cliente todavia debe de esta venta se descuenta primero; solo
  -- se reembolsa lo que exceda. Antes una venta fiada devuelta entera se
  -- "reembolsaba" en efectivo y la deuda seguia en la cuenta del cliente.
  SELECT COALESCE(SUM(monto_aplicado_deuda), 0) INTO v_aplicado_prev
  FROM devoluciones_venta WHERE venta_id = p_venta_id;

  v_pendiente := GREATEST(
    COALESCE(v_venta.total, 0) - COALESCE(v_venta.monto_abonado, 0) - v_aplicado_prev, 0);
  v_aplicado := LEAST(v_monto_devolucion, v_pendiente);
  v_reembolso := v_monto_devolucion - v_aplicado;

  IF v_reembolso > 0 AND v_metodo = 'CUENTA_CORRIENTE' AND v_venta.cliente_id IS NULL THEN
    RAISE EXCEPTION 'Para devolver a cuenta corriente la venta tiene que tener un cliente';
  END IF;

  -- ----------------------------------------------------------------
  -- Step 4: INSERT devoluciones_venta
  -- ----------------------------------------------------------------
  INSERT INTO devoluciones_venta (
    venta_id, numero_devolucion, motivo, tipo, monto_devolucion, estado,
    observaciones, procesado_por, organization_id,
    metodo_reembolso, reembolso_referencia, fecha_reembolso, reembolso_procesado_por,
    monto_aplicado_deuda, idempotency_key
  ) VALUES (
    p_venta_id, p_numero_devolucion, p_motivo, v_tipo, v_monto_devolucion, 'COMPLETADA',
    NULLIF(p_observaciones, ''), p_user_id, p_org_id,
    v_metodo::metodo_reembolso,
    NULLIF(p_reembolso_referencia, ''),
    CASE WHEN v_metodo IS NOT NULL AND v_reembolso > 0 THEN now() ELSE NULL END,
    CASE WHEN v_metodo IS NOT NULL AND v_reembolso > 0 THEN p_user_id ELSE NULL END,
    v_aplicado, NULLIF(p_idempotency_key, '')
  ) RETURNING id INTO v_dev_id;

  -- ----------------------------------------------------------------
  -- Step 5: INSERT items_devolucion (precio PAGADO por unidad: neto de línea
  -- escalado por venta.total/neto_total, así los subtotales reconcilian con
  -- monto_devolucion).
  -- ----------------------------------------------------------------
  FOR elem IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_unit_net := devolucion_unit_net(elem->>'itemVentaId', p_venta_id);
    v_paid_unit := CASE
                     WHEN v_neto_total > 0
                       THEN v_unit_net * COALESCE(v_venta.total, 0) / v_neto_total
                     ELSE 0
                   END;

    -- 330: el producto sale del item vendido, no del body (antes se podia
    -- reponer stock de cualquier producto mandando otro inventarioId).
    SELECT inventario_id INTO v_inv_id
    FROM items_venta WHERE id = elem->>'itemVentaId' AND venta_id = p_venta_id;

    INSERT INTO items_devolucion (
      devolucion_id, item_venta_id, inventario_id, cantidad, precio_unitario, subtotal, restaurar_stock
    ) VALUES (
      v_dev_id,
      elem->>'itemVentaId',
      v_inv_id,
      (elem->>'cantidad')::integer,
      ROUND(v_paid_unit, 2),
      ROUND(v_paid_unit * (elem->>'cantidad')::integer, 2),
      (elem->>'restaurarStock')::boolean
    );
  END LOOP;

  -- ----------------------------------------------------------------
  -- Step 6: Stock restoration + retiro de series
  -- ----------------------------------------------------------------
  FOR elem IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    SELECT inventario_id INTO v_inv_id
    FROM items_venta WHERE id = elem->>'itemVentaId' AND venta_id = p_venta_id;

    IF v_inv_id IS NULL THEN
      CONTINUE;
    END IF;

    -- fecha_garantia_vence está sobrecargado: registrar_series_ingreso
    -- (175_lotes_series.sql:431) lo estampa en el ALTA con la garantía del
    -- PROVEEDOR, y la venta solo lo pisa cuando la línea llevaba días de
    -- garantía (ELSE fecha_garantia_vence). Si la línea se vendió con 0 días, lo
    -- que hay ahí es del proveedor y borrarlo destruye dato bueno.
    SELECT dias_garantia INTO v_line_warranty_days
    FROM items_venta
    WHERE id = elem->>'itemVentaId' AND venta_id = p_venta_id;

    IF (elem->>'restaurarStock')::boolean THEN
      BEGIN
        PERFORM registrar_devolucion_stock(
          v_inv_id, p_org_id, p_user_id,
          (elem->>'cantidad')::integer, v_dev_id,
          'Devolución ' || p_numero_devolucion || ' - ' || p_motivo,
          NULL, p_venta_id
        );
      EXCEPTION
        WHEN SQLSTATE 'P0002' THEN
          RAISE WARNING 'Devolución %: inventario % no encontrado, stock no restaurado',
            p_numero_devolucion, v_inv_id;
      END;
    END IF;

    -- Las series se retiran con o sin reposición: la unidad dejó de estar en
    -- manos del cliente en ambos casos. `fecha_garantia_vence` se limpia solo
    -- si la puso esta venta — si la serie vuelve al stock con la fecha del
    -- comprador anterior, marcar_serie_vendida (175) la relee al revenderla y
    -- la marca GARANTIA_ACTIVA heredando una garantía que nadie compró.
    IF (elem->>'restaurarStock')::boolean THEN
      -- Vuelve a stock: se corta el vínculo con la venta, si no una devolución
      -- posterior de otra línea podría re-elegir la misma serie.
      UPDATE inventario_series
      SET estado = 'DISPONIBLE', fecha_venta = NULL, venta_id = NULL,
          cliente_id = NULL, fecha_garantia_vence = CASE
            WHEN COALESCE(v_line_warranty_days, 0) > 0 THEN NULL
            ELSE fecha_garantia_vence END, updated_at = now()
      WHERE id IN (
        SELECT id FROM inventario_series
        WHERE organization_id = p_org_id
          AND inventario_id   = v_inv_id
          AND venta_id        = p_venta_id
          AND estado::text   IN ('VENDIDO', 'GARANTIA_ACTIVA')
        ORDER BY fecha_venta DESC
        LIMIT (elem->>'cantidad')::integer
      );
    ELSE
      -- Sin reposición no vuelve al stock vendible: queda DEVUELTO, y se
      -- conserva venta_id como rastro de de dónde salió.
      UPDATE inventario_series
      SET estado = 'DEVUELTO', fecha_garantia_vence = CASE
            WHEN COALESCE(v_line_warranty_days, 0) > 0 THEN NULL
            ELSE fecha_garantia_vence END, updated_at = now()
      WHERE id IN (
        SELECT id FROM inventario_series
        WHERE organization_id = p_org_id
          AND inventario_id   = v_inv_id
          AND venta_id        = p_venta_id
          AND estado::text   IN ('VENDIDO', 'GARANTIA_ACTIVA')
        ORDER BY fecha_venta DESC
        LIMIT (elem->>'cantidad')::integer
      );
    END IF;
  END LOOP;

  -- ----------------------------------------------------------------
  -- Step 6b: Retirar la garantía de las líneas que quedaron 100% devueltas
  -- ----------------------------------------------------------------
  -- Corre DESPUÉS del Step 5, así que items_devolucion ya incluye este batch y
  -- el acumulado se lee de una sola fuente. Solo ACTIVA: una RECLAMADA ya tiene
  -- historia propia y una VENCIDA cumplió su plazo — reescribirlas borraría por
  -- qué terminaron así.
  FOR elem IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    SELECT cantidad INTO v_line_sold
    FROM items_venta
    WHERE id = elem->>'itemVentaId' AND venta_id = p_venta_id;

    SELECT COALESCE(SUM(id4.cantidad), 0)
    INTO v_line_returned
    FROM items_devolucion id4
    JOIN devoluciones_venta dv4 ON dv4.id = id4.devolucion_id
    WHERE dv4.venta_id = p_venta_id
      AND id4.item_venta_id = elem->>'itemVentaId';

    IF v_line_sold IS NOT NULL AND v_line_returned >= v_line_sold THEN
      UPDATE garantias_venta
      SET estado = 'ANULADA'
      WHERE organization_id = p_org_id
        AND item_venta_id   = elem->>'itemVentaId'
        AND estado::text    = 'ACTIVA';
    END IF;
  END LOOP;

  -- ----------------------------------------------------------------
  -- Step 7: CC refund — FATAL (no handler → rolls back on failure; fixes H-2)
  -- ----------------------------------------------------------------
  -- 330: primero lo que descuenta la deuda de la venta (compensa su CARGO),
  -- despues el reembolso a cuenta corriente, solo por el excedente.
  IF v_aplicado > 0 AND v_venta.cliente_id IS NOT NULL THEN
    PERFORM devolver_cuenta_corriente(
      p_org_id, v_venta.cliente_id, v_aplicado,
      'VENTA', p_venta_id, p_user_id,
      'Devolucion ' || p_numero_devolucion || ' (descuenta saldo pendiente)', v_venta.sucursal_id
    );
  END IF;

  IF v_reembolso > 0 AND v_metodo = 'CUENTA_CORRIENTE' THEN
    PERFORM devolver_cuenta_corriente(
      p_org_id, v_venta.cliente_id, v_reembolso,
      'VENTA', p_venta_id, p_user_id,
      'Devolucion ' || p_numero_devolucion, v_venta.sucursal_id
    );
  END IF;

  -- 330: estado de pago con lo que la devolucion cubrio del saldo
  IF v_aplicado > 0 THEN
    v_cobertura := COALESCE(v_venta.monto_abonado, 0) + v_aplicado_prev + v_aplicado;
    UPDATE ventas
    SET estado_pago = CASE
          WHEN v_cobertura >= v_venta.total THEN 'PAGADO'
          WHEN v_cobertura > 0 THEN 'PAGADO_PARCIAL'
          ELSE 'PENDIENTE'
        END
    WHERE id = p_venta_id;
  END IF;

  -- ----------------------------------------------------------------
  -- Step 8: Return result
  -- ----------------------------------------------------------------
  RETURN jsonb_build_object(
    'id', v_dev_id, 'tipo', v_tipo, 'montoDevolucion', v_monto_devolucion,
    'montoAplicadoDeuda', v_aplicado, 'montoReembolso', v_reembolso,
    'replayed', false
  );

END;
$function$;

DROP VIEW IF EXISTS public.v_garantias;

CREATE VIEW public.v_garantias
WITH (security_invoker = true) AS
SELECT
  g.id,
  'REPARACION'::TEXT                                              AS origen,
  g.organization_id,
  o.sucursal_id,
  o.tecnico_id,
  NULL::TEXT                                                      AS vendedor_id,
  o.cliente_id,
  c.nombre                                                        AS cliente_nombre,
  c.telefono                                                      AS cliente_telefono,
  o.dispositivo                                                   AS descripcion,
  o.id                                                            AS orden_id,
  o.numero_orden,
  o.codigo_orden,
  o.estado::TEXT                                                  AS orden_estado,
  NULL::TEXT                                                      AS venta_id,
  NULL::INTEGER                                                   AS numero_venta,
  NULL::TEXT                                                      AS numero_garantia,
  COALESCE(o.codigo_orden, o.numero_orden::TEXT)                  AS referencia,
  g.dias_validez,
  g.fecha_inicio,
  g.fecha_vencimiento,
  (g.fecha_vencimiento AT TIME ZONE org.zona_horaria)::DATE       AS dia_vencimiento,
  g.estado::TEXT                                                  AS estado_guardado,
  FALSE                                                           AS anulada,
  (ra.id IS NOT NULL)                                             AS tiene_reclamo_abierto,
  ra.id                                                           AS reclamo_id,
  ra.estado::TEXT                                                 AS reclamo_estado,
  ra.descripcion                                                  AS reclamo_descripcion,
  ra.fecha_reclamo                                                AS reclamo_fecha,
  ra.orden_reingreso_id                                           AS reclamo_orden_reingreso_id,
  COALESCE(ro.codigo_orden, '#' || ro.numero_orden::TEXT)         AS reclamo_orden_reingreso_numero,
  g.alcance                                                       AS alcance,
  g.exclusiones                                                   AS exclusiones,
  o.imei                                                          AS serie
FROM garantias g
JOIN ordenes_servicio o ON o.id = g.orden_id
JOIN organizations org  ON org.id = g.organization_id
LEFT JOIN clientes c    ON c.id = o.cliente_id
LEFT JOIN LATERAL (
  SELECT r.id, r.estado, r.descripcion, r.fecha_reclamo, r.orden_reingreso_id
    FROM reclamos_garantia r
   WHERE r.garantia_id = g.id
     AND r.estado IN ('PENDIENTE', 'EN_REVISION', 'ACEPTADO')
   ORDER BY r.fecha_reclamo DESC
   LIMIT 1
) ra ON TRUE
LEFT JOIN ordenes_servicio ro ON ro.id = ra.orden_reingreso_id
WHERE NOT o.es_practica
UNION ALL
SELECT
  gv.id,
  'VENTA'::TEXT,
  gv.organization_id,
  v.sucursal_id,
  NULL::TEXT,
  v.vendedor_id,
  v.cliente_id,
  COALESCE(c.nombre, v.cliente_nombre),
  COALESCE(c.telefono, v.cliente_telefono),
  iv.descripcion,
  NULL::TEXT,
  NULL::INTEGER,
  NULL::TEXT,
  NULL::TEXT,
  v.id,
  v.numero_venta,
  gv.numero_garantia,
  v.numero_venta::TEXT,
  gv.dias_validez,
  gv.fecha_inicio,
  gv.fecha_vencimiento,
  (gv.fecha_vencimiento AT TIME ZONE org.zona_horaria)::DATE,
  gv.estado::TEXT,
  (gv.estado = 'ANULADA' OR v.estado = 'ANULADA'),
  (ra.id IS NOT NULL),
  ra.id,
  ra.estado::TEXT,
  ra.descripcion,
  ra.fecha_reclamo,
  ra.orden_reingreso_id,
  COALESCE(ro.codigo_orden, '#' || ro.numero_orden::TEXT),
  NULL::TEXT,
  gv.exclusiones,
  (SELECT string_agg(s.numero_serie, ' ' ORDER BY s.numero_serie)
     FROM inventario_series s
    WHERE s.venta_id = v.id AND s.inventario_id = iv.inventario_id)
FROM garantias_venta gv
JOIN ventas v           ON v.id = gv.venta_id
JOIN items_venta iv     ON iv.id = gv.item_venta_id
JOIN organizations org  ON org.id = gv.organization_id
LEFT JOIN clientes c    ON c.id = v.cliente_id
LEFT JOIN LATERAL (
  SELECT r.id, r.estado, r.descripcion, r.fecha_reclamo, r.orden_reingreso_id
    FROM reclamos_garantia r
   WHERE r.garantia_venta_id = gv.id
     AND r.estado IN ('PENDIENTE', 'EN_REVISION', 'ACEPTADO')
   ORDER BY r.fecha_reclamo DESC
   LIMIT 1
) ra ON TRUE
LEFT JOIN ordenes_servicio ro ON ro.id = ra.orden_reingreso_id;

-- Permisos: ACL final = postgres + service_role. Mismo criterio que la 347, la 356 y la 400.
REVOKE ALL ON public.v_garantias FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.v_garantias TO service_role;

COMMENT ON VIEW public.v_garantias IS
  'Garantias de reparacion (garantias) y de venta (garantias_venta) con columnas normalizadas, el reclamo '
  'abierto de cada una (reclamos_garantia, los dos origenes), la cobertura (alcance, exclusiones) y serie '
  '(IMEI de la orden o series vendidas en la linea) para buscar. dia_vencimiento es el dia calendario en la zona '
  'horaria de la org; el estado VIGENTE / POR_VENCER / VENCIDA lo deriva la API (lib/garantias). Hereda RLS '
  '(security_invoker); solo service_role la lee. OJO: CREATE OR REPLACE VIEW pierde security_invoker si no lo '
  'repite, y recrearla devuelve los grants por default (repetir el REVOKE). Migraciones 400, 401 y 444.';

ALTER TABLE reclamos_garantia DROP CONSTRAINT IF EXISTS reclamos_garantia_resolucion_por_origen;
ALTER TABLE reclamos_garantia DROP CONSTRAINT IF EXISTS reclamos_garantia_cantidad_check;
ALTER TABLE reclamos_garantia DROP COLUMN IF EXISTS tipo_resolucion;
ALTER TABLE reclamos_garantia DROP COLUMN IF EXISTS cantidad;
ALTER TABLE reclamos_garantia DROP COLUMN IF EXISTS serie_id;
ALTER TABLE reclamos_garantia DROP COLUMN IF EXISTS serie_reemplazo_id;
ALTER TABLE reclamos_garantia DROP COLUMN IF EXISTS costo_reemplazo;
ALTER TABLE reclamos_garantia DROP COLUMN IF EXISTS devolucion_id;
