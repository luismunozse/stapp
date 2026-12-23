-- Garantías: resolver un reclamo de VENTA por re-ingreso, cambio o reintegro.
--
-- Tanda B de docs/superpowers/specs/2026-12-15-garantias-decidir-costo-recupero-design.md.
-- (Aplicar después de la 454: el número 445 estaba reservado.)
--
-- 1. reclamos_garantia
--    - tipo_resolucion: REINGRESO | CAMBIO | REINTEGRO. NULL mientras no se
--      aceptó. Lo completa el trigger reclamos_garantia_normalizar: aceptar
--      sin decir cómo es un re-ingreso (el código anterior a esta migración no
--      manda la columna). Los de reparación solo admiten REINGRESO.
--    - serie_id y cantidad: QUÉ unidad de la línea falló. serie_reemplazo_id y
--      costo_reemplazo: la unidad entregada en un cambio y su costo de ese
--      momento, en moneda local (NULL = no se conoce). devolucion_id: la
--      devolución que creó un reintegro.
--
-- 2. registrar_devolucion_nucleo acepta "serieIds" en cada ítem
--    La devolución marca como DEVUELTO N series de la línea por fecha_venta
--    DESC. Un reintegro devuelve UNA unidad concreta: la serie pedida va
--    primero. Sin "serieIds" se comporta igual que antes. Es la única
--    diferencia con la definición de la 330 (renombrada por la 356).
--
-- 3. Estado de la garantía de venta al cerrar un reclamo
--    El trigger de la 401 la devolvía siempre a ACTIVA. Si la línea quedó 100%
--    devuelta (un reintegro, o una devolución hecha con el reclamo abierto) o
--    la venta está anulada, ahora queda ANULADA. La devolución sola no
--    alcanza: solo anula las ACTIVA y con un reclamo abierto está RECLAMADA.
--
-- 4. resolver_reclamo_venta_cambio
--    Entrega otra unidad igual. Todo en una transacción: baja el stock con un
--    movimiento SALIDA / CAMBIO_GARANTIA (no es una venta: no toca ventas,
--    pagos, caja ni cuenta corriente), marca la serie fallada como DEVUELTO,
--    vincula la nueva a la venta con el MISMO vencimiento y cierra el reclamo.
--
-- 5. resolver_reclamo_venta_reintegro
--    registrar_devolucion_atomica sobre esa unidad, sin reponer stock. Si el
--    reembolso es en efectivo, el egreso de caja va en la misma transacción.
--
--    Las dos funciones toman la venta y después el reclamo FOR UPDATE, y solo
--    siguen si el reclamo está por decidir: el segundo clic recibe
--    RECLAMO_YA_DECIDIDO y no mueve nada.
--
-- 6. v_garantias.serie deja de listar la serie que un cambio reemplazó en esa
--    garantía. El resto de la vista, igual que en la 444.
--
-- Errores esperados: "CODIGO: texto para mostrar" (lib/garantias/resolver-venta.ts).
-- Sin grants a anon ni authenticated: todo pasa por service_role.
-- Idempotente. Rollback: rollback/445_rollback.sql. Verificación: verify/445_probes.sql.

SET LOCAL lock_timeout = '3s';

-- ── 1. Columnas ────────────────────────────────────────────────────────────

ALTER TABLE reclamos_garantia ADD COLUMN IF NOT EXISTS tipo_resolucion TEXT;
ALTER TABLE reclamos_garantia ADD COLUMN IF NOT EXISTS cantidad INTEGER NOT NULL DEFAULT 1;
ALTER TABLE reclamos_garantia ADD COLUMN IF NOT EXISTS serie_id TEXT;
ALTER TABLE reclamos_garantia ADD COLUMN IF NOT EXISTS serie_reemplazo_id TEXT;
ALTER TABLE reclamos_garantia ADD COLUMN IF NOT EXISTS costo_reemplazo NUMERIC(12,2);
ALTER TABLE reclamos_garantia ADD COLUMN IF NOT EXISTS devolucion_id TEXT;

UPDATE reclamos_garantia
   SET tipo_resolucion = 'REINGRESO'
 WHERE tipo_resolucion IS NULL
   AND estado IN ('ACEPTADO', 'RESUELTO');

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reclamos_garantia_tipo_resolucion_check'
                  AND conrelid = 'public.reclamos_garantia'::regclass) THEN
    ALTER TABLE reclamos_garantia ADD CONSTRAINT reclamos_garantia_tipo_resolucion_check
      CHECK (tipo_resolucion IS NULL OR tipo_resolucion IN ('REINGRESO', 'CAMBIO', 'REINTEGRO'));
  END IF;
  -- Cambio y reintegro son de venta: una reparación siempre re-ingresa.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reclamos_garantia_resolucion_por_origen'
                  AND conrelid = 'public.reclamos_garantia'::regclass) THEN
    ALTER TABLE reclamos_garantia ADD CONSTRAINT reclamos_garantia_resolucion_por_origen
      CHECK (garantia_venta_id IS NOT NULL OR COALESCE(tipo_resolucion, 'REINGRESO') = 'REINGRESO');
  END IF;
  -- Una serie es una unidad.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reclamos_garantia_cantidad_check'
                  AND conrelid = 'public.reclamos_garantia'::regclass) THEN
    ALTER TABLE reclamos_garantia ADD CONSTRAINT reclamos_garantia_cantidad_check
      CHECK (cantidad >= 1 AND (serie_id IS NULL OR cantidad = 1));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reclamos_garantia_costo_reemplazo_check'
                  AND conrelid = 'public.reclamos_garantia'::regclass) THEN
    ALTER TABLE reclamos_garantia ADD CONSTRAINT reclamos_garantia_costo_reemplazo_check
      CHECK (costo_reemplazo IS NULL OR costo_reemplazo >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reclamos_garantia_serie_id_fkey'
                  AND conrelid = 'public.reclamos_garantia'::regclass) THEN
    ALTER TABLE reclamos_garantia ADD CONSTRAINT reclamos_garantia_serie_id_fkey
      FOREIGN KEY (serie_id) REFERENCES inventario_series(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reclamos_garantia_serie_reemplazo_id_fkey'
                  AND conrelid = 'public.reclamos_garantia'::regclass) THEN
    ALTER TABLE reclamos_garantia ADD CONSTRAINT reclamos_garantia_serie_reemplazo_id_fkey
      FOREIGN KEY (serie_reemplazo_id) REFERENCES inventario_series(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reclamos_garantia_devolucion_id_fkey'
                  AND conrelid = 'public.reclamos_garantia'::regclass) THEN
    ALTER TABLE reclamos_garantia ADD CONSTRAINT reclamos_garantia_devolucion_id_fkey
      FOREIGN KEY (devolucion_id) REFERENCES devoluciones_venta(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS reclamos_garantia_serie_idx
  ON reclamos_garantia (serie_id) WHERE serie_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS reclamos_garantia_serie_reemplazo_idx
  ON reclamos_garantia (serie_reemplazo_id) WHERE serie_reemplazo_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS reclamos_garantia_devolucion_uidx
  ON reclamos_garantia (devolucion_id) WHERE devolucion_id IS NOT NULL;

COMMENT ON COLUMN reclamos_garantia.tipo_resolucion IS
  'Cómo se resolvió al aceptarlo: REINGRESO, CAMBIO o REINTEGRO (los dos últimos, solo venta). NULL si no se aceptó. Migración 445.';
COMMENT ON COLUMN reclamos_garantia.cantidad IS
  'Unidades de la línea que fallaron (venta). Con serie, siempre 1. Migración 445.';
COMMENT ON COLUMN reclamos_garantia.serie_id IS 'La unidad que falló, si el producto lleva series (venta). Migración 445.';
COMMENT ON COLUMN reclamos_garantia.serie_reemplazo_id IS 'La unidad entregada en un cambio, si lleva serie. Migración 445.';
COMMENT ON COLUMN reclamos_garantia.costo_reemplazo IS
  'Costo total de lo entregado en un cambio, en moneda local y al momento del cambio. NULL = desconocido. Migración 445.';
COMMENT ON COLUMN reclamos_garantia.devolucion_id IS 'La devolución que creó un reintegro. Migración 445.';

-- ── 2. Triggers de reclamos_garantia (base: 401) ───────────────────────────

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

  -- 445: aceptado sin decir cómo = re-ingreso. Si vuelve a estar por decidir
  -- (no se pudo crear la orden) o se rechaza, no hay resolución.
  IF NEW.estado IN ('ACEPTADO', 'RESUELTO') THEN
    NEW.tipo_resolucion := COALESCE(NEW.tipo_resolucion, 'REINGRESO');
  ELSE
    NEW.tipo_resolucion := NULL;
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
      -- 445: sin unidades en manos del cliente no queda nada que cubrir. Una
      -- ANULADA no se toca nunca (el WHERE solo mira RECLAMADA).
      UPDATE garantias_venta gv
         SET estado = CASE
               WHEN v.estado::TEXT = 'ANULADA'
                 OR COALESCE((SELECT SUM(d.cantidad) FROM items_devolucion d
                               WHERE d.item_venta_id = gv.item_venta_id), 0) >= iv.cantidad
               THEN 'ANULADA'::estado_garantia_venta
               ELSE 'ACTIVA'::estado_garantia_venta END
        FROM ventas v, items_venta iv
       WHERE gv.id = v_garantia_venta_id
         AND v.id = gv.venta_id
         AND iv.id = gv.item_venta_id
         AND gv.estado::TEXT = 'RECLAMADA';
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.reclamos_garantia_sincronizar_garantia() FROM PUBLIC, anon, authenticated;

-- ── 3. La devolución puede apuntar a una serie concreta (base: 330 / 356) ──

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
        -- 445: primero las series pedidas; sin serieIds, el orden de siempre.
        ORDER BY COALESCE(elem->'serieIds' ? id, FALSE) DESC, fecha_venta DESC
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
        -- 445: primero las series pedidas; sin serieIds, el orden de siempre.
        ORDER BY COALESCE(elem->'serieIds' ? id, FALSE) DESC, fecha_venta DESC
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

REVOKE EXECUTE ON FUNCTION public.registrar_devolucion_nucleo(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.registrar_devolucion_nucleo(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT)
  TO service_role;

-- ── 4. Resolver un reclamo de venta ────────────────────────────────────────

-- Toma la venta, el reclamo y la unidad que falló, y valida que se pueda
-- resolver. Lo comparten el cambio y el reintegro.
-- Orden de los locks: venta -> reclamo -> producto -> series (el mismo que
-- usan la devolución y la venta para producto y series).
CREATE OR REPLACE FUNCTION public.tomar_reclamo_venta(
  p_org_id            TEXT,
  p_reclamo_id        TEXT,
  p_serie_fallada_id  TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_venta_id    TEXT;
  v_venta       ventas%ROWTYPE;
  v_reclamo     reclamos_garantia%ROWTYPE;
  v_garantia    garantias_venta%ROWTYPE;
  v_item        items_venta%ROWTYPE;
  v_devueltas   INTEGER;
  v_serie_id    TEXT;
  v_serie       inventario_series%ROWTYPE;
BEGIN
  SELECT gv.venta_id INTO v_venta_id
    FROM reclamos_garantia r
    JOIN garantias_venta gv ON gv.id = r.garantia_venta_id
   WHERE r.id = p_reclamo_id AND r.organization_id = p_org_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'RECLAMO_NO_ENCONTRADO: No encontramos ese reclamo de venta.';
  END IF;

  SELECT * INTO v_venta FROM ventas
   WHERE id = v_venta_id AND organization_id = p_org_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'RECLAMO_NO_ENCONTRADO: No encontramos la venta de ese reclamo.';
  END IF;

  SELECT * INTO v_reclamo FROM reclamos_garantia WHERE id = p_reclamo_id FOR UPDATE;
  IF v_reclamo.estado::TEXT NOT IN ('PENDIENTE', 'EN_REVISION') THEN
    RAISE EXCEPTION 'RECLAMO_YA_DECIDIDO: Este reclamo ya se decidió.';
  END IF;
  IF v_venta.estado::TEXT <> 'COMPLETADA' THEN
    RAISE EXCEPTION 'VENTA_ANULADA: La venta está anulada: el reclamo solo se puede rechazar.';
  END IF;

  SELECT * INTO v_garantia FROM garantias_venta WHERE id = v_reclamo.garantia_venta_id;
  IF v_garantia.estado::TEXT = 'ANULADA' THEN
    RAISE EXCEPTION 'GARANTIA_ANULADA: La garantía está anulada: el reclamo solo se puede rechazar.';
  END IF;

  SELECT * INTO v_item FROM items_venta WHERE id = v_garantia.item_venta_id AND venta_id = v_venta.id;
  SELECT COALESCE(SUM(d.cantidad), 0) INTO v_devueltas
    FROM items_devolucion d WHERE d.item_venta_id = v_item.id;
  IF v_reclamo.cantidad > v_item.cantidad - v_devueltas THEN
    RAISE EXCEPTION 'UNIDAD_NO_DISPONIBLE: El reclamo es por % y al cliente le quedan % sin devolver.',
      v_reclamo.cantidad, GREATEST(v_item.cantidad - v_devueltas, 0);
  END IF;

  IF v_item.inventario_id IS NOT NULL THEN
    PERFORM 1 FROM inventario WHERE id = v_item.inventario_id AND organization_id = p_org_id FOR UPDATE;

    v_serie_id := COALESCE(NULLIF(p_serie_fallada_id, ''), v_reclamo.serie_id);
    IF v_serie_id IS NULL AND EXISTS (
      SELECT 1 FROM inventario_series s
       WHERE s.venta_id = v_venta.id AND s.inventario_id = v_item.inventario_id
         AND s.organization_id = p_org_id AND s.estado IN ('VENDIDO', 'GARANTIA_ACTIVA')
    ) THEN
      RAISE EXCEPTION 'SERIE_REQUERIDA: Elegí el número de serie de la unidad que falló.';
    END IF;
    IF v_serie_id IS NOT NULL THEN
      SELECT * INTO v_serie FROM inventario_series
       WHERE id = v_serie_id AND venta_id = v_venta.id AND inventario_id = v_item.inventario_id
         AND organization_id = p_org_id AND estado IN ('VENDIDO', 'GARANTIA_ACTIVA')
       FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'SERIE_INVALIDA: La serie que falló no es de esta venta o ya se devolvió.';
      END IF;
      IF v_reclamo.cantidad <> 1 THEN
        RAISE EXCEPTION 'SERIE_INVALIDA: Un reclamo con número de serie es por una sola unidad.';
      END IF;
    END IF;
  ELSIF NULLIF(p_serie_fallada_id, '') IS NOT NULL THEN
    RAISE EXCEPTION 'SERIE_INVALIDA: Este producto no lleva número de serie.';
  END IF;

  RETURN jsonb_build_object(
    'ventaId', v_venta.id,
    'numeroVenta', v_venta.numero_venta,
    'sucursalId', v_venta.sucursal_id,
    'clienteId', v_venta.cliente_id,
    'itemVentaId', v_item.id,
    'inventarioId', v_item.inventario_id,
    'costoVendido', v_item.costo_unitario_snapshot,
    'diasGarantia', COALESCE(v_item.dias_garantia, 0),
    'cantidad', v_reclamo.cantidad,
    'serieId', v_serie.id,
    'numeroSerie', v_serie.numero_serie,
    'vencimiento', v_garantia.fecha_vencimiento
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.resolver_reclamo_venta_cambio(
  p_org_id              TEXT,
  p_reclamo_id          TEXT,
  p_user_id             TEXT,
  p_serie_fallada_id    TEXT DEFAULT NULL,
  p_serie_reemplazo_id  TEXT DEFAULT NULL,
  p_causa               TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_t           JSONB;
  v_cantidad    INTEGER;
  v_inv         inventario%ROWTYPE;
  v_nueva       inventario_series%ROWTYPE;
  v_libre       INTEGER;
  v_unitario    NUMERIC;
  v_costo       NUMERIC;
  v_deposito    TEXT;
  v_vence       DATE;
  v_resolucion  TEXT;
  v_mov_id      TEXT;
BEGIN
  v_t := tomar_reclamo_venta(p_org_id, p_reclamo_id, p_serie_fallada_id);
  v_cantidad := (v_t->>'cantidad')::INTEGER;

  IF v_t->>'inventarioId' IS NULL THEN
    RAISE EXCEPTION 'SIN_PRODUCTO: Lo que se vendió no está en el inventario: no hay de dónde sacar el cambio.';
  END IF;
  SELECT * INTO v_inv FROM inventario
   WHERE id = v_t->>'inventarioId' AND organization_id = p_org_id AND deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SIN_PRODUCTO: El producto ya no está en el inventario: no hay de dónde sacar el cambio.';
  END IF;

  -- Lo reservado (pedidos del catálogo) no se entrega, igual que en el POS (406).
  v_libre := COALESCE(v_inv.stock, 0) - GREATEST(COALESCE(v_inv.stock_reservado, 0), 0);
  IF v_libre < v_cantidad THEN
    RAISE EXCEPTION 'STOCK_INSUFICIENTE: No hay stock de "%" para el cambio. Disponible: %.', v_inv.nombre, GREATEST(v_libre, 0);
  END IF;

  IF COALESCE(v_inv.trackea_series, FALSE) THEN
    IF v_cantidad <> 1 THEN
      RAISE EXCEPTION 'SERIE_INVALIDA: Este producto lleva número de serie: el cambio es de a una unidad.';
    END IF;
    IF NULLIF(p_serie_reemplazo_id, '') IS NULL THEN
      RAISE EXCEPTION 'SERIE_REEMPLAZO_REQUERIDA: Elegí el número de serie de la unidad que entregás.';
    END IF;
    SELECT * INTO v_nueva FROM inventario_series
     WHERE id = p_serie_reemplazo_id AND inventario_id = v_inv.id
       AND organization_id = p_org_id AND estado = 'DISPONIBLE'
     FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'SERIE_REEMPLAZO_INVALIDA: La serie elegida para el cambio ya no está disponible.';
    END IF;
  ELSIF NULLIF(p_serie_reemplazo_id, '') IS NOT NULL THEN
    RAISE EXCEPTION 'SERIE_REEMPLAZO_INVALIDA: Este producto no lleva número de serie.';
  END IF;

  -- Costo de lo que se entrega, en moneda local: el de la serie, el de su
  -- lote o el del producto. En un producto en divisa esos tres están en su
  -- moneda: vale el costo local que guardó la venta (443), o nada.
  IF v_inv.moneda IS NULL THEN
    v_unitario := COALESCE(
      v_nueva.costo_unitario,
      (SELECT l.costo_unitario FROM inventario_lotes l WHERE l.id = v_nueva.lote_id AND l.organization_id = p_org_id),
      v_inv.precio_compra);
  ELSE
    v_unitario := (v_t->>'costoVendido')::NUMERIC;
  END IF;
  v_costo := ROUND(v_unitario * v_cantidad, 2);

  -- Stock: total, depósito y movimiento.
  UPDATE inventario SET stock = stock - v_cantidad, updated_at = NOW() WHERE id = v_inv.id;
  v_deposito := descontar_stock_deposito(
    v_inv.id, p_org_id,
    COALESCE(v_nueva.deposito_id, get_deposito_de_sucursal(v_t->>'sucursalId')),
    v_cantidad, FALSE);
  INSERT INTO movimientos_inventario (
    inventario_id, tipo, cantidad, stock_anterior, stock_posterior,
    referencia_id, referencia_tipo, observaciones, usuario_id, organization_id,
    deposito_id, lote_id, serie_ids
  ) VALUES (
    v_inv.id, 'SALIDA', v_cantidad, v_inv.stock, v_inv.stock - v_cantidad,
    p_reclamo_id, 'CAMBIO_GARANTIA',
    'Cambio por garantía de la venta V' || LPAD(v_t->>'numeroVenta', GREATEST(4, LENGTH(v_t->>'numeroVenta')), '0'),
    p_user_id, p_org_id,
    v_deposito, v_nueva.lote_id, CASE WHEN v_nueva.id IS NOT NULL THEN ARRAY[v_nueva.id] END
  ) RETURNING id INTO v_mov_id;

  -- La fallada sale de circulación. Conserva venta_id como rastro, igual que
  -- una devolución sin reposición (316).
  IF v_t->>'serieId' IS NOT NULL THEN
    UPDATE inventario_series
       SET estado = 'DEVUELTO',
           fecha_garantia_vence = CASE WHEN (v_t->>'diasGarantia')::INTEGER > 0 THEN NULL ELSE fecha_garantia_vence END,
           updated_at = NOW()
     WHERE id = v_t->>'serieId';
  END IF;

  -- La nueva pasa a ser la de la venta, con el vencimiento original.
  IF v_nueva.id IS NOT NULL THEN
    SELECT ((v_t->>'vencimiento')::TIMESTAMPTZ AT TIME ZONE COALESCE(o.zona_horaria, 'America/Argentina/Buenos_Aires'))::DATE
      INTO v_vence FROM organizations o WHERE o.id = p_org_id;
    UPDATE inventario_series
       SET estado = 'GARANTIA_ACTIVA', venta_id = v_t->>'ventaId', cliente_id = v_t->>'clienteId',
           fecha_venta = NOW(), fecha_garantia_vence = v_vence, updated_at = NOW()
     WHERE id = v_nueva.id;
    IF v_nueva.lote_id IS NOT NULL THEN
      UPDATE inventario_lotes
         SET cantidad_actual = GREATEST(cantidad_actual - 1, 0),
             estado = CASE WHEN cantidad_actual - 1 <= 0 AND estado = 'ACTIVO' THEN 'AGOTADO' ELSE estado END,
             updated_at = NOW()
       WHERE id = v_nueva.lote_id AND organization_id = p_org_id;
    END IF;
  END IF;

  v_resolucion := CASE
    WHEN v_nueva.id IS NOT NULL THEN
      'Cambio por otro igual: se entregó la serie ' || v_nueva.numero_serie
      || COALESCE(' en lugar de la ' || (v_t->>'numeroSerie'), '') || '.'
    WHEN v_cantidad > 1 THEN 'Cambio por otros iguales (' || v_cantidad || ' unidades).'
    ELSE 'Cambio por otro igual.' END;

  UPDATE reclamos_garantia
     SET estado = 'RESUELTO',
         tipo_resolucion = 'CAMBIO',
         serie_id = v_t->>'serieId',
         serie_reemplazo_id = v_nueva.id,
         costo_reemplazo = v_costo,
         causa = COALESCE(NULLIF(p_causa, ''), causa),
         decidido_por = p_user_id,
         fecha_decision = NOW(),
         fecha_resolucion = NOW(),
         resolucion = v_resolucion
   WHERE id = p_reclamo_id;

  RETURN jsonb_build_object(
    'ventaId', v_t->>'ventaId', 'movimientoId', v_mov_id, 'cantidad', v_cantidad,
    'serieFalladaId', v_t->>'serieId', 'serieReemplazoId', v_nueva.id,
    'numeroSerieReemplazo', v_nueva.numero_serie, 'costoReemplazo', v_costo);
END;
$$;

CREATE OR REPLACE FUNCTION public.resolver_reclamo_venta_reintegro(
  p_org_id               TEXT,
  p_reclamo_id           TEXT,
  p_user_id              TEXT,
  p_serie_fallada_id     TEXT DEFAULT NULL,
  p_metodo_reembolso     TEXT DEFAULT NULL,
  p_reembolso_referencia TEXT DEFAULT NULL,
  p_causa                TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_t         JSONB;
  v_dev       JSONB;
  v_metodo    TEXT := NULLIF(p_metodo_reembolso, '');
  v_reembolso NUMERIC;
  v_sucursal  TEXT;
  v_sesion    TEXT;
  v_egreso    TEXT;
BEGIN
  v_t := tomar_reclamo_venta(p_org_id, p_reclamo_id, p_serie_fallada_id);

  IF v_metodo = 'CREDITO_TIENDA' THEN
    v_metodo := 'CUENTA_CORRIENTE';
  END IF;

  v_dev := registrar_devolucion_atomica(
    p_org_id, v_t->>'ventaId', p_user_id, NULL,
    'Reintegro por garantía', NULL, v_metodo, NULLIF(p_reembolso_referencia, ''),
    jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'itemVentaId', v_t->>'itemVentaId',
      'cantidad', (v_t->>'cantidad')::INTEGER,
      'restaurarStock', FALSE,
      'serieIds', CASE WHEN v_t->>'serieId' IS NOT NULL THEN jsonb_build_array(v_t->>'serieId') END
    ))),
    'reclamo-garantia:' || p_reclamo_id
  );
  v_reembolso := COALESCE((v_dev->>'montoReembolso')::NUMERIC, 0);

  -- Un reclamo resuelto con plata tiene que decir por dónde salió. Levanta y
  -- deshace la devolución entera.
  IF v_reembolso > 0 AND v_metodo IS NULL THEN
    RAISE EXCEPTION 'METODO_REQUERIDO: Elegí cómo le devolvés la plata al cliente.';
  END IF;

  -- Efectivo: el egreso de caja, con la misma forma que registrarEgresoCajaEfectivo
  -- (lib/caja-utils.ts), pero adentro de la transacción. Sin caja abierta queda
  -- sin sesión, igual que en una devolución.
  IF v_reembolso > 0 AND v_metodo = 'EFECTIVO' THEN
    v_sucursal := COALESCE(v_t->>'sucursalId',
      (SELECT s.id FROM sucursales s WHERE s.organization_id = p_org_id AND s.principal AND s.deleted_at IS NULL LIMIT 1));
    SELECT sc.id INTO v_sesion FROM sesiones_caja sc
     WHERE sc.organization_id = p_org_id AND sc.sucursal_id = v_sucursal AND sc.estado = 'ABIERTA'
     ORDER BY sc.opened_at DESC LIMIT 1;
    INSERT INTO movimientos_caja (
      organization_id, sesion_caja_id, tipo, monto, metodo_pago, concepto, observaciones,
      usuario_id, afecta_rentabilidad, sucursal_id, origen
    ) VALUES (
      p_org_id, v_sesion, 'EGRESO', v_reembolso, 'EFECTIVO',
      'Devolución ' || (v_dev->>'numero'), 'Reintegro en efectivo por garantía',
      p_user_id, FALSE, v_sucursal, 'DEVOLUCION'
    ) RETURNING id INTO v_egreso;
  END IF;

  -- Cierra el reclamo: el trigger deja la garantía ANULADA si no quedan
  -- unidades sin devolver, y ACTIVA si quedan.
  UPDATE reclamos_garantia
     SET estado = 'RESUELTO',
         tipo_resolucion = 'REINTEGRO',
         serie_id = v_t->>'serieId',
         devolucion_id = v_dev->>'id',
         causa = COALESCE(NULLIF(p_causa, ''), causa),
         decidido_por = p_user_id,
         fecha_decision = NOW(),
         fecha_resolucion = NOW(),
         resolucion = 'Reintegro por garantía (devolución ' || (v_dev->>'numero') || ').'
   WHERE id = p_reclamo_id;

  RETURN v_dev || jsonb_build_object(
    'ventaId', v_t->>'ventaId', 'cantidad', (v_t->>'cantidad')::INTEGER,
    'serieFalladaId', v_t->>'serieId', 'metodoReembolso', v_metodo, 'egresoCajaId', v_egreso);
END;
$$;

REVOKE ALL ON FUNCTION public.tomar_reclamo_venta(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.resolver_reclamo_venta_cambio(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.resolver_reclamo_venta_reintegro(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tomar_reclamo_venta(TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.resolver_reclamo_venta_cambio(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.resolver_reclamo_venta_reintegro(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;

COMMENT ON FUNCTION public.resolver_reclamo_venta_cambio(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) IS
  'Resuelve un reclamo de venta entregando otra unidad igual. No es una venta: no toca ventas, pagos, caja ni cuenta corriente. Migración 445.';
COMMENT ON FUNCTION public.resolver_reclamo_venta_reintegro(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) IS
  'Resuelve un reclamo de venta con una devolución sin reponer stock y su egreso de caja si es en efectivo. Migración 445.';

-- ── 5. Vista unificada (base: 444) ─────────────────────────────────────────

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
    WHERE s.venta_id = v.id AND s.inventario_id = iv.inventario_id
      AND NOT EXISTS (SELECT 1 FROM reclamos_garantia rc
                       WHERE rc.garantia_venta_id = gv.id AND rc.serie_id = s.id
                         AND rc.tipo_resolucion = 'CAMBIO'))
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
  '(IMEI de la orden o series vendidas en la linea, sin las que reemplazo un cambio) para buscar. dia_vencimiento es el dia calendario en la zona '
  'horaria de la org; el estado VIGENTE / POR_VENCER / VENCIDA lo deriva la API (lib/garantias). Hereda RLS '
  '(security_invoker); solo service_role la lee. OJO: CREATE OR REPLACE VIEW pierde security_invoker si no lo '
  'repite, y recrearla devuelve los grants por default (repetir el REVOKE). Migraciones 400, 401, 444 y 445.';
