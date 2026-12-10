-- Rollback de la 425: sincronizar_monto_lineas_orden (420), total_cobrado_orden (345)
-- y anular_cobro_orden_atomica (269) vuelven a su definicion anterior.

CREATE OR REPLACE FUNCTION sincronizar_monto_lineas_orden(
  p_orden_id TEXT,
  p_suma_anterior NUMERIC
)
RETURNS JSON AS $$
DECLARE
  v_presupuesto NUMERIC;
  v_costo_final NUMERIC;
  v_total_cobrado NUMERIC;
  v_estado ordenes_servicio.estado%TYPE;
  v_suma_nueva NUMERIC;
  v_campo TEXT;
  v_valor_actual NUMERIC;
  v_nuevo_monto NUMERIC;
  v_actualizado BOOLEAN := FALSE;
  v_limpiar_huerfano BOOLEAN := FALSE;
BEGIN
  SELECT presupuesto, costo_final, total_cobrado, estado
  INTO v_presupuesto, v_costo_final, v_total_cobrado, v_estado
  FROM ordenes_servicio
  WHERE id = p_orden_id
  FOR UPDATE;

  -- Orden borrada (cascade sobre repuestos_orden): nada que sincronizar.
  IF NOT FOUND THEN
    RETURN json_build_object('montoActualizado', false, 'sumaLineas', NULL);
  END IF;

  v_suma_nueva := suma_lineas_orden(p_orden_id);

  -- === CAMPO VIVO — espejo de campoSincronizadoPara ===
  v_campo := CASE
    WHEN v_estado IN ('RECIBIDO', 'EN_DIAGNOSTICO', 'PRESUPUESTADO') THEN 'presupuesto'
    WHEN v_estado IN ('APROBADO', 'EN_REPARACION', 'ESPERANDO_REPUESTO', 'REPARADO') THEN 'costo_final'
    ELSE NULL
  END;

  IF v_campo IS NOT NULL THEN
    v_valor_actual := CASE WHEN v_campo = 'presupuesto' THEN v_presupuesto ELSE v_costo_final END;

    -- === SYNC RULE — espejo de calcularCostoFinalSincronizado ===
    IF COALESCE(v_total_cobrado, 0) <= 0
       AND (v_valor_actual IS NULL OR ABS(v_valor_actual - p_suma_anterior) < 0.005)
    THEN
      IF v_suma_nueva <= 0 THEN
        v_nuevo_monto := NULL;
      ELSE
        v_nuevo_monto := v_suma_nueva;
      END IF;

      -- === STATE GUARD — espejo de ESTADOS_*_BLOQUEADO ===
      IF (v_nuevo_monto IS NULL OR v_nuevo_monto = 0)
         AND (
           (v_campo = 'costo_final' AND v_estado IN ('REPARADO', 'ENTREGADO', 'ENTREGADO_SIN_REPARACION', 'ENTREGADO_SIN_COBRO'))
           OR (v_campo = 'presupuesto' AND v_estado = 'PRESUPUESTADO')
         )
      THEN
        NULL; -- no-op: se deja el monto como esta
      ELSIF v_campo = 'presupuesto' THEN
        -- HUERFANO (304): un costo_final que coincide con la suma anterior lo
        -- escribio la regla previa a la 303. Mismo UPDATE para no disparar dos
        -- veces el trigger de la 277.
        v_limpiar_huerfano := v_costo_final IS NOT NULL
          AND ABS(v_costo_final - p_suma_anterior) < 0.005;

        IF v_limpiar_huerfano THEN
          UPDATE ordenes_servicio
          SET presupuesto = v_nuevo_monto, costo_final = NULL
          WHERE id = p_orden_id;
        ELSE
          UPDATE ordenes_servicio SET presupuesto = v_nuevo_monto WHERE id = p_orden_id;
        END IF;
        v_actualizado := TRUE;
      ELSE
        UPDATE ordenes_servicio SET costo_final = v_nuevo_monto WHERE id = p_orden_id;
        v_actualizado := TRUE;
      END IF;
    END IF;
  END IF;

  RETURN json_build_object(
    'campoSincronizado', CASE WHEN v_actualizado THEN v_campo ELSE NULL END,
    'montoActualizado', v_actualizado,
    'costoFinalHuerfanoLimpiado', v_limpiar_huerfano,
    'costoFinalActualizado', v_actualizado AND v_campo = 'costo_final',
    'sumaLineas', v_suma_nueva
  );
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION total_cobrado_orden(p_orden_id TEXT)
RETURNS DECIMAL AS $$
  SELECT GREATEST(
    COALESCE((SELECT SUM(c.monto)
                FROM cobros_orden c
               WHERE c.orden_id = p_orden_id AND c.anulado = FALSE), 0),
    COALESCE((SELECT SUM(p.monto)
                FROM pagos_parciales p
                JOIN facturas f ON f.id = p.factura_id
               WHERE f.orden_id = p_orden_id
                 AND f.estado_pago::text <> 'ANULADA'), 0)
  );
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION anular_cobro_orden_atomica(
  p_org_id     TEXT,
  p_orden_id   TEXT,
  p_cobro_id   TEXT,
  p_usuario_id TEXT,
  p_motivo     TEXT
) RETURNS JSONB AS $$
DECLARE
  v_cobro      RECORD;
  v_cliente_id TEXT;
  v_sucursal_id TEXT;
BEGIN
  -- 1. Lock cobro
  SELECT id, monto, anulado, metodo_pago
    INTO v_cobro
    FROM cobros_orden
    WHERE id = p_cobro_id AND orden_id = p_orden_id AND organization_id = p_org_id
    FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cobro no encontrado';
  END IF;

  -- 2. Guard: already cancelled
  IF v_cobro.anulado THEN
    RAISE EXCEPTION 'El cobro ya fue anulado';
  END IF;

  -- 3. Get cliente_id and sucursal_id from the orden
  SELECT cliente_id, sucursal_id INTO v_cliente_id, v_sucursal_id
    FROM ordenes_servicio
    WHERE id = p_orden_id AND organization_id = p_org_id;

  -- 4. FIRST reverse CC credit (FATAL — if this fails, the whole txn rolls back
  --    and anulado=true is never committed, which is exactly the fix for bug B)
  IF v_cobro.metodo_pago = 'CUENTA_CORRIENTE' AND v_cliente_id IS NOT NULL THEN
    PERFORM devolver_cuenta_corriente(
      p_org_id, v_cliente_id, v_cobro.monto,
      'ORDEN', p_orden_id, p_usuario_id,
      'Anulacion de cobro con cuenta corriente', v_sucursal_id
    );
  END IF;

  -- 5. Mark as cancelled (only runs if step 4 succeeded)
  UPDATE cobros_orden
    SET anulado       = true,
        anulado_at    = now(),
        anulado_por   = p_usuario_id,
        anulado_motivo = p_motivo
    WHERE id = p_cobro_id;

  -- 6. Recalculate cobro state
  PERFORM recalcular_estado_cobro(p_orden_id);

  RETURN jsonb_build_object('success', true);
END;
$$ LANGUAGE plpgsql;
