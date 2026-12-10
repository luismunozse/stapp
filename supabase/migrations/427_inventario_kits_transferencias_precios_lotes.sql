-- ============================================================================
-- 427: inventario. Kits sin deposito mantienen el detalle por deposito;
--      transferencias toman los locks en orden; importar precios no duplica el
--      historial; "lotes por vencer" usa el dia de la organizacion
-- ============================================================================
-- Cuatro partes independientes. Las partes 3 y 4 explican su problema en su
-- propio encabezado, mas abajo.
-- Un archivo por vez: node scripts/db-run.mjs supabase/migrations/427_...sql
-- (dry-run por defecto, --apply para confirmar). Sin BEGIN/COMMIT a proposito.
-- Solo redefine tres funciones con la MISMA firma: el codigo no cambia de
-- contrato, se puede aplicar antes o despues de mergear.
-- Auditoria 2026-12-09, hallazgo 3.13 y "Inventario" de la seccion 4.
--
-- PROBLEMA 1 (kits, migracion 177)
-- ensamblar_kit_atomic y desensamblar_kit_atomic solo tocaban
-- inventario_depositos cuando recibian p_deposito_id. Sin deposito (ADMIN
-- viendo "todas las sucursales") movian inventario.stock y nada mas: el total
-- del kit y de cada componente dejaba de coincidir con la suma por deposito.
-- Ensamblar 2 kits con 4 pantallas: pantallas total 6, detalle por deposito 10.
--
-- CAMBIO 1
-- Sin deposito usan los helpers de la 206, igual que adjust_stock_atomic:
--   - lo que SALE (componentes al ensamblar, kit al desensamblar) se descuenta
--     con descontar_stock_deposito(..., NULL, cantidad, false): principal
--     primero y despues donde haya stock;
--   - lo que ENTRA (kit al ensamblar, componentes al desensamblar) va al
--     deposito principal con incrementar_stock_deposito(..., NULL, cantidad).
-- El movimiento guarda el deposito efectivo en vez de NULL. Con deposito
-- explicito el texto es el de la 177, sin cambios. Una organizacion sin
-- deposito principal recibe P0011 (ORG_SIN_DEPOSITO_PRINCIPAL), como en los
-- ajustes; las rutas de kits lo devuelven como 400.
--
-- PROBLEMA 2 (transferencias, migracion 169)
-- transferir_stock_atomic calculaba el orden de bloqueo (v_first_id,
-- v_second_id) y no lo usaba: bloqueaba siempre origen y despues destino. Dos
-- transferencias cruzadas del mismo articulo (A->B y B->A) al mismo tiempo se
-- bloqueaban entre si y Postgres abortaba una con "deadlock detected" (500).
--
-- CAMBIO 2
-- Se asegura la fila del destino y se bloquean las dos filas en orden de
-- deposito_id, el mismo orden que usa descontar_stock_deposito (206). El resto
-- del texto es el de la 169.
--
-- DATOS EXISTENTES
-- Esta migracion no repara el desfasaje que ya hayan dejado los kits
-- ensamblados sin deposito. Dry-run (solo lectura) para medirlo:
--   SELECT i.organization_id, i.id, i.codigo, i.nombre, i.stock AS total,
--          COALESCE(SUM(d.stock), 0) AS suma_depositos
--     FROM inventario i
--     LEFT JOIN inventario_depositos d ON d.inventario_id = i.id
--    WHERE i.deleted_at IS NULL
--      AND i.id IN (SELECT inventario_id FROM movimientos_inventario
--                    WHERE referencia_tipo IN ('ENSAMBLAJE_KIT', 'DESENSAMBLAJE_KIT')
--                      AND deposito_id IS NULL)
--    GROUP BY i.organization_id, i.id, i.codigo, i.nombre, i.stock
--   HAVING i.stock <> COALESCE(SUM(d.stock), 0);
-- En la revision del 2026-10-13 (PR #456) no habia kits en uso en produccion.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION ensamblar_kit_atomic(
  p_kit_id                  TEXT,
  p_cantidad_a_ensamblar    INTEGER,
  p_org_id                  TEXT,
  p_user_id                 TEXT,
  p_deposito_id             TEXT DEFAULT NULL,
  p_motivo                  TEXT DEFAULT NULL
) RETURNS JSONB AS $$
DECLARE
  v_kit                inventario%ROWTYPE;
  v_componentes        JSONB := '[]'::JSONB;
  v_comp_row           RECORD;
  v_comp_inv           inventario%ROWTYPE;
  v_dep_row            inventario_depositos%ROWTYPE;
  v_disponible         INTEGER;
  v_consumir           INTEGER;
  v_ref_id             TEXT;
  v_stock_anterior     INTEGER;
  v_stock_posterior    INTEGER;
  v_ids                TEXT[];
  v_id                 TEXT;
  v_dep_mov            TEXT;  -- 427: deposito efectivo del movimiento
BEGIN
  IF p_cantidad_a_ensamblar IS NULL OR p_cantidad_a_ensamblar <= 0 THEN
    RAISE EXCEPTION 'Cantidad a ensamblar debe ser > 0'
      USING ERRCODE = '22023';
  END IF;

  -- Validar kit
  SELECT * INTO v_kit FROM inventario
    WHERE id = p_kit_id
      AND organization_id = p_org_id
      AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Kit no encontrado' USING ERRCODE = 'P0002';
  END IF;

  IF v_kit.es_kit = false THEN
    RAISE EXCEPTION 'El item no es un kit' USING ERRCODE = '22023';
  END IF;

  IF v_kit.tipo_kit <> 'ENSAMBLADO' THEN
    RAISE EXCEPTION 'Solo kits ENSAMBLADO pueden ensamblarse (tipo actual: %)', v_kit.tipo_kit
      USING ERRCODE = '22023';
  END IF;

  -- Validar depósito si provisto
  IF p_deposito_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM depositos
      WHERE id = p_deposito_id
        AND organization_id = p_org_id
        AND deleted_at IS NULL
        AND activo = true
    ) THEN
      RAISE EXCEPTION 'Depósito inválido o inactivo' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  -- Verificar receta no vacía
  IF NOT EXISTS (
    SELECT 1 FROM inventario_kit_items
    WHERE kit_id = p_kit_id AND organization_id = p_org_id
  ) THEN
    RAISE EXCEPTION 'El kit no tiene receta definida' USING ERRCODE = '22023';
  END IF;

  -- Recolectar ids (kit + componentes) y ordenar para lock determinista
  SELECT array_agg(DISTINCT x ORDER BY x) INTO v_ids
  FROM (
    SELECT p_kit_id AS x
    UNION
    SELECT componente_id FROM inventario_kit_items
    WHERE kit_id = p_kit_id AND organization_id = p_org_id
  ) s;

  -- Lock pesimista de todas las filas inventario en orden determinista
  FOREACH v_id IN ARRAY v_ids LOOP
    PERFORM 1 FROM inventario WHERE id = v_id FOR UPDATE;
  END LOOP;

  -- Validar stock disponible de cada componente y consumir
  FOR v_comp_row IN
    SELECT ki.componente_id, ki.cantidad,
           inv.nombre AS comp_nombre, inv.codigo AS comp_codigo,
           inv.stock AS comp_stock,
           COALESCE(inv.stock_reservado, 0) AS comp_reservado
    FROM inventario_kit_items ki
    JOIN inventario inv ON inv.id = ki.componente_id
    WHERE ki.kit_id = p_kit_id
      AND ki.organization_id = p_org_id
    ORDER BY ki.orden, ki.componente_id
  LOOP
    v_consumir := v_comp_row.cantidad * p_cantidad_a_ensamblar;
    v_disponible := v_comp_row.comp_stock - v_comp_row.comp_reservado;

    IF v_disponible < v_consumir THEN
      RAISE EXCEPTION 'Stock insuficiente de componente "%": disponible %, requerido %',
        v_comp_row.comp_nombre, v_disponible, v_consumir
        USING ERRCODE = 'P0003';
    END IF;

    -- Si hay depósito, validar y descontar también de inventario_depositos
    IF p_deposito_id IS NOT NULL THEN
      SELECT * INTO v_dep_row FROM inventario_depositos
        WHERE inventario_id = v_comp_row.componente_id
          AND deposito_id = p_deposito_id
        FOR UPDATE;

      IF NOT FOUND OR (v_dep_row.stock - v_dep_row.stock_reservado) < v_consumir THEN
        RAISE EXCEPTION 'Stock insuficiente de componente "%" en depósito seleccionado',
          v_comp_row.comp_nombre
          USING ERRCODE = 'P0003';
      END IF;

      UPDATE inventario_depositos
        SET stock = stock - v_consumir, updated_at = NOW()
        WHERE inventario_id = v_comp_row.componente_id
          AND deposito_id = p_deposito_id;
      v_dep_mov := p_deposito_id;
    ELSE
      -- 427: sin deposito, el detalle se descuenta igual (principal primero y
      -- despues donde haya stock). El total ya se valido arriba.
      v_dep_mov := descontar_stock_deposito(
        v_comp_row.componente_id, p_org_id, NULL, v_consumir, false);
    END IF;

    v_stock_anterior := v_comp_row.comp_stock;
    v_stock_posterior := v_stock_anterior - v_consumir;

    UPDATE inventario
      SET stock = v_stock_posterior, updated_at = NOW()
      WHERE id = v_comp_row.componente_id;

    INSERT INTO movimientos_inventario (
      inventario_id, tipo, cantidad,
      stock_anterior, stock_posterior,
      deposito_id, referencia_id, referencia_tipo,
      usuario_id, organization_id, observaciones
    ) VALUES (
      v_comp_row.componente_id, 'ENSAMBLAJE_KIT_OUT', v_consumir,
      v_stock_anterior, v_stock_posterior,
      v_dep_mov, p_kit_id, 'ENSAMBLAJE_KIT',
      p_user_id, p_org_id,
      COALESCE(p_motivo, format('Consumido para ensamblar %s x "%s"',
        p_cantidad_a_ensamblar, v_kit.nombre))
    );

    v_componentes := v_componentes || jsonb_build_object(
      'componenteId', v_comp_row.componente_id,
      'nombre', v_comp_row.comp_nombre,
      'codigo', v_comp_row.comp_codigo,
      'cantidadConsumida', v_consumir,
      'stockPosterior', v_stock_posterior
    );
  END LOOP;

  -- Incrementar kit
  v_stock_anterior := v_kit.stock;
  v_stock_posterior := v_stock_anterior + p_cantidad_a_ensamblar;

  UPDATE inventario
    SET stock = v_stock_posterior, updated_at = NOW()
    WHERE id = p_kit_id;

  -- Si hay depósito, sumar también en inventario_depositos
  IF p_deposito_id IS NOT NULL THEN
    INSERT INTO inventario_depositos
      (inventario_id, deposito_id, stock, stock_reservado, organization_id)
    VALUES (p_kit_id, p_deposito_id, p_cantidad_a_ensamblar, 0, p_org_id)
    ON CONFLICT (inventario_id, deposito_id) DO UPDATE
      SET stock = inventario_depositos.stock + EXCLUDED.stock,
          updated_at = NOW();
    v_dep_mov := p_deposito_id;
  ELSE
    -- 427: sin deposito, el kit armado entra al deposito principal.
    v_dep_mov := incrementar_stock_deposito(
      p_kit_id, p_org_id, NULL, p_cantidad_a_ensamblar);
  END IF;

  v_ref_id := generate_cuid();

  INSERT INTO movimientos_inventario (
    inventario_id, tipo, cantidad,
    stock_anterior, stock_posterior,
    deposito_id, referencia_id, referencia_tipo,
    usuario_id, organization_id, observaciones
  ) VALUES (
    p_kit_id, 'ENSAMBLAJE_KIT_IN', p_cantidad_a_ensamblar,
    v_stock_anterior, v_stock_posterior,
    v_dep_mov, v_ref_id, 'ENSAMBLAJE_KIT',
    p_user_id, p_org_id,
    COALESCE(p_motivo, format('Ensamblaje de %s unidades', p_cantidad_a_ensamblar))
  );

  RETURN jsonb_build_object(
    'success', true,
    'kitId', p_kit_id,
    'cantidadEnsamblada', p_cantidad_a_ensamblar,
    'stockAnterior', v_stock_anterior,
    'stockPosterior', v_stock_posterior,
    'componentesConsumidos', v_componentes,
    'referenciaId', v_ref_id
  );
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION ensamblar_kit_atomic(TEXT,INTEGER,TEXT,TEXT,TEXT,TEXT) IS
  'Ensambla N unidades de un kit ENSAMBLADO: consume componentes (según receta) e incrementa el kit. Lock pesimista ordenado por id. Genera movimientos ENSAMBLAJE_KIT_OUT/IN. Sin depósito mantiene el detalle por depósito (427): consume principal-primero y el kit entra al principal. ERRCODE: P0002 no encontrado, P0003 stock insuficiente, P0011 org sin depósito principal, 22023 args inválidos.';

CREATE OR REPLACE FUNCTION desensamblar_kit_atomic(
  p_kit_id        TEXT,
  p_cantidad      INTEGER,
  p_org_id        TEXT,
  p_user_id       TEXT,
  p_deposito_id   TEXT DEFAULT NULL,
  p_motivo        TEXT DEFAULT NULL
) RETURNS JSONB AS $$
DECLARE
  v_kit                inventario%ROWTYPE;
  v_componentes        JSONB := '[]'::JSONB;
  v_comp_row           RECORD;
  v_dep_kit_row        inventario_depositos%ROWTYPE;
  v_devolver           INTEGER;
  v_ref_id             TEXT;
  v_stock_anterior     INTEGER;
  v_stock_posterior    INTEGER;
  v_ids                TEXT[];
  v_id                 TEXT;
  v_dep_mov            TEXT;  -- 427: deposito efectivo del movimiento
BEGIN
  IF p_cantidad IS NULL OR p_cantidad <= 0 THEN
    RAISE EXCEPTION 'Cantidad a desensamblar debe ser > 0'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_kit FROM inventario
    WHERE id = p_kit_id
      AND organization_id = p_org_id
      AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Kit no encontrado' USING ERRCODE = 'P0002';
  END IF;

  IF v_kit.es_kit = false OR v_kit.tipo_kit <> 'ENSAMBLADO' THEN
    RAISE EXCEPTION 'Solo kits ENSAMBLADO pueden desensamblarse'
      USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM inventario_kit_items
    WHERE kit_id = p_kit_id AND organization_id = p_org_id
  ) THEN
    RAISE EXCEPTION 'El kit no tiene receta definida' USING ERRCODE = '22023';
  END IF;

  IF p_deposito_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM depositos
      WHERE id = p_deposito_id
        AND organization_id = p_org_id
        AND deleted_at IS NULL
        AND activo = true
    ) THEN
      RAISE EXCEPTION 'Depósito inválido o inactivo' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  -- Lock determinista
  SELECT array_agg(DISTINCT x ORDER BY x) INTO v_ids
  FROM (
    SELECT p_kit_id AS x
    UNION
    SELECT componente_id FROM inventario_kit_items
    WHERE kit_id = p_kit_id AND organization_id = p_org_id
  ) s;

  FOREACH v_id IN ARRAY v_ids LOOP
    PERFORM 1 FROM inventario WHERE id = v_id FOR UPDATE;
  END LOOP;

  -- Validar stock kit
  IF v_kit.stock < p_cantidad THEN
    RAISE EXCEPTION 'Stock insuficiente del kit: disponible %, solicitado %',
      v_kit.stock, p_cantidad
      USING ERRCODE = 'P0003';
  END IF;

  IF p_deposito_id IS NOT NULL THEN
    SELECT * INTO v_dep_kit_row FROM inventario_depositos
      WHERE inventario_id = p_kit_id AND deposito_id = p_deposito_id
      FOR UPDATE;
    IF NOT FOUND OR v_dep_kit_row.stock < p_cantidad THEN
      RAISE EXCEPTION 'Stock insuficiente del kit en depósito seleccionado'
        USING ERRCODE = 'P0003';
    END IF;
    UPDATE inventario_depositos
      SET stock = stock - p_cantidad, updated_at = NOW()
      WHERE inventario_id = p_kit_id AND deposito_id = p_deposito_id;
    v_dep_mov := p_deposito_id;
  ELSE
    -- 427: sin deposito, el detalle del kit se descuenta igual (principal
    -- primero y despues donde haya stock). El total ya se valido arriba.
    v_dep_mov := descontar_stock_deposito(p_kit_id, p_org_id, NULL, p_cantidad, false);
  END IF;

  -- Decrementar kit
  v_stock_anterior := v_kit.stock;
  v_stock_posterior := v_stock_anterior - p_cantidad;
  UPDATE inventario
    SET stock = v_stock_posterior, updated_at = NOW()
    WHERE id = p_kit_id;

  v_ref_id := generate_cuid();

  INSERT INTO movimientos_inventario (
    inventario_id, tipo, cantidad,
    stock_anterior, stock_posterior,
    deposito_id, referencia_id, referencia_tipo,
    usuario_id, organization_id, observaciones
  ) VALUES (
    p_kit_id, 'ENSAMBLAJE_KIT_OUT', p_cantidad,
    v_stock_anterior, v_stock_posterior,
    v_dep_mov, v_ref_id, 'DESENSAMBLAJE_KIT',
    p_user_id, p_org_id,
    COALESCE(p_motivo, format('Desensamblaje de %s unidades', p_cantidad))
  );

  -- Devolver componentes
  FOR v_comp_row IN
    SELECT ki.componente_id, ki.cantidad,
           inv.nombre AS comp_nombre, inv.codigo AS comp_codigo,
           inv.stock AS comp_stock
    FROM inventario_kit_items ki
    JOIN inventario inv ON inv.id = ki.componente_id
    WHERE ki.kit_id = p_kit_id
      AND ki.organization_id = p_org_id
    ORDER BY ki.orden, ki.componente_id
  LOOP
    v_devolver := v_comp_row.cantidad * p_cantidad;
    v_stock_anterior := v_comp_row.comp_stock;
    v_stock_posterior := v_stock_anterior + v_devolver;

    UPDATE inventario
      SET stock = v_stock_posterior, updated_at = NOW()
      WHERE id = v_comp_row.componente_id;

    IF p_deposito_id IS NOT NULL THEN
      INSERT INTO inventario_depositos
        (inventario_id, deposito_id, stock, stock_reservado, organization_id)
      VALUES (v_comp_row.componente_id, p_deposito_id, v_devolver, 0, p_org_id)
      ON CONFLICT (inventario_id, deposito_id) DO UPDATE
        SET stock = inventario_depositos.stock + EXCLUDED.stock,
            updated_at = NOW();
      v_dep_mov := p_deposito_id;
    ELSE
      -- 427: sin deposito, los componentes recuperados entran al principal.
      v_dep_mov := incrementar_stock_deposito(
        v_comp_row.componente_id, p_org_id, NULL, v_devolver);
    END IF;

    INSERT INTO movimientos_inventario (
      inventario_id, tipo, cantidad,
      stock_anterior, stock_posterior,
      deposito_id, referencia_id, referencia_tipo,
      usuario_id, organization_id, observaciones
    ) VALUES (
      v_comp_row.componente_id, 'ENSAMBLAJE_KIT_IN', v_devolver,
      v_stock_anterior, v_stock_posterior,
      v_dep_mov, p_kit_id, 'DESENSAMBLAJE_KIT',
      p_user_id, p_org_id,
      COALESCE(p_motivo, format('Recuperado de desensamblaje de %s x "%s"',
        p_cantidad, v_kit.nombre))
    );

    v_componentes := v_componentes || jsonb_build_object(
      'componenteId', v_comp_row.componente_id,
      'nombre', v_comp_row.comp_nombre,
      'codigo', v_comp_row.comp_codigo,
      'cantidadDevuelta', v_devolver,
      'stockPosterior', v_stock_posterior
    );
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'kitId', p_kit_id,
    'cantidadDesensamblada', p_cantidad,
    'componentesDevueltos', v_componentes,
    'referenciaId', v_ref_id
  );
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION desensamblar_kit_atomic(TEXT,INTEGER,TEXT,TEXT,TEXT,TEXT) IS
  'Desensambla N unidades de un kit: decrementa kit, devuelve componentes según receta. Inverso de ensamblar_kit_atomic. Sin depósito mantiene el detalle por depósito (427). ERRCODE: P0002 no encontrado, P0003 stock insuficiente, P0011 org sin depósito principal.';

CREATE OR REPLACE FUNCTION transferir_stock_atomic(
  p_inventario_id     TEXT,
  p_organization_id   TEXT,
  p_user_id           TEXT,
  p_deposito_origen   TEXT,
  p_deposito_destino  TEXT,
  p_cantidad          INTEGER,
  p_motivo            TEXT DEFAULT NULL
) RETURNS JSONB AS $$
DECLARE
  v_origen_row        inventario_depositos%ROWTYPE;
  v_destino_row       inventario_depositos%ROWTYPE;
  v_disponible_origen INTEGER;
  v_dep_origen        depositos%ROWTYPE;
  v_dep_destino       depositos%ROWTYPE;
  v_ref_id            TEXT;
  v_mov_out_id        TEXT;
  v_mov_in_id         TEXT;
BEGIN
  IF p_cantidad IS NULL OR p_cantidad <= 0 THEN
    RAISE EXCEPTION 'Cantidad debe ser > 0'
      USING ERRCODE = '22023';
  END IF;

  IF p_deposito_origen = p_deposito_destino THEN
    RAISE EXCEPTION 'Depósito origen y destino deben ser distintos'
      USING ERRCODE = '22023';
  END IF;

  -- Validar depósitos (ambos pertenecen a la misma org, activos)
  SELECT * INTO v_dep_origen FROM depositos
    WHERE id = p_deposito_origen
      AND organization_id = p_organization_id
      AND deleted_at IS NULL
      AND activo = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Depósito origen inválido o inactivo'
      USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_dep_destino FROM depositos
    WHERE id = p_deposito_destino
      AND organization_id = p_organization_id
      AND deleted_at IS NULL
      AND activo = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Depósito destino inválido o inactivo'
      USING ERRCODE = 'P0002';
  END IF;

  -- Verificar inventario y org
  IF NOT EXISTS (
    SELECT 1 FROM inventario
    WHERE id = p_inventario_id
      AND organization_id = p_organization_id
      AND deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Item no encontrado'
      USING ERRCODE = 'P0002';
  END IF;

  -- 427: lock determinista. La 169 calculaba el orden y no lo usaba (bloqueaba
  -- origen y despues destino): A->B y B->A a la vez terminaban en deadlock.
  -- Se asegura la fila del destino para que haya algo que bloquear y se toman
  -- las dos en orden de deposito_id, igual que descontar_stock_deposito (206).
  PERFORM asegurar_fila_deposito(p_inventario_id, p_deposito_destino, p_organization_id);
  PERFORM 1 FROM inventario_depositos
    WHERE inventario_id = p_inventario_id
      AND deposito_id IN (p_deposito_origen, p_deposito_destino)
    ORDER BY deposito_id
    FOR UPDATE;

  -- Fila origen (ya bloqueada; puede no existir)
  SELECT * INTO v_origen_row FROM inventario_depositos
    WHERE inventario_id = p_inventario_id AND deposito_id = p_deposito_origen
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sin stock en depósito origen'
      USING ERRCODE = 'P0003';
  END IF;

  v_disponible_origen := v_origen_row.stock - v_origen_row.stock_reservado;
  IF v_disponible_origen < p_cantidad THEN
    RAISE EXCEPTION 'Stock insuficiente en origen. Disponible: %, Solicitado: %',
      v_disponible_origen, p_cantidad
      USING ERRCODE = 'P0003';
  END IF;

  -- Lock / upsert fila destino
  SELECT * INTO v_destino_row FROM inventario_depositos
    WHERE inventario_id = p_inventario_id AND deposito_id = p_deposito_destino
    FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO inventario_depositos (inventario_id, deposito_id, stock, stock_reservado, organization_id)
    VALUES (p_inventario_id, p_deposito_destino, 0, 0, p_organization_id)
    RETURNING * INTO v_destino_row;
  END IF;

  -- Aplicar transferencia
  UPDATE inventario_depositos
    SET stock = stock - p_cantidad, updated_at = NOW()
    WHERE inventario_id = p_inventario_id AND deposito_id = p_deposito_origen;

  UPDATE inventario_depositos
    SET stock = stock + p_cantidad, updated_at = NOW()
    WHERE inventario_id = p_inventario_id AND deposito_id = p_deposito_destino;

  -- Referencia común para correlacionar los dos movimientos
  v_ref_id := generate_cuid();

  INSERT INTO movimientos_inventario (
    inventario_id, tipo, cantidad,
    stock_anterior, stock_posterior,
    deposito_id, deposito_destino_id,
    referencia_id, referencia_tipo,
    usuario_id, organization_id, observaciones
  ) VALUES (
    p_inventario_id, 'TRANSFERENCIA_OUT', p_cantidad,
    v_origen_row.stock, v_origen_row.stock - p_cantidad,
    p_deposito_origen, p_deposito_destino,
    v_ref_id, 'TRANSFERENCIA',
    p_user_id, p_organization_id,
    COALESCE(p_motivo, format('Transferencia a %s', v_dep_destino.nombre))
  )
  RETURNING id INTO v_mov_out_id;

  INSERT INTO movimientos_inventario (
    inventario_id, tipo, cantidad,
    stock_anterior, stock_posterior,
    deposito_id, deposito_destino_id,
    referencia_id, referencia_tipo,
    usuario_id, organization_id, observaciones
  ) VALUES (
    p_inventario_id, 'TRANSFERENCIA_IN', p_cantidad,
    v_destino_row.stock, v_destino_row.stock + p_cantidad,
    p_deposito_destino, p_deposito_origen,
    v_ref_id, 'TRANSFERENCIA',
    p_user_id, p_organization_id,
    COALESCE(p_motivo, format('Transferencia desde %s', v_dep_origen.nombre))
  )
  RETURNING id INTO v_mov_in_id;

  RETURN jsonb_build_object(
    'success', true,
    'referenciaId', v_ref_id,
    'movimientoOutId', v_mov_out_id,
    'movimientoInId', v_mov_in_id,
    'origen', jsonb_build_object(
      'depositoId', p_deposito_origen,
      'stockAnterior', v_origen_row.stock,
      'stockPosterior', v_origen_row.stock - p_cantidad
    ),
    'destino', jsonb_build_object(
      'depositoId', p_deposito_destino,
      'stockAnterior', v_destino_row.stock,
      'stockPosterior', v_destino_row.stock + p_cantidad
    )
  );
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION transferir_stock_atomic(TEXT,TEXT,TEXT,TEXT,TEXT,INTEGER,TEXT) IS
  'Transferencia atómica de stock entre depósitos de la misma org. Lock pesimista ordenado por id para evitar deadlock. Genera 2 movimientos (OUT/IN) correlacionados por referencia_id. ERRCODE: P0002 no encontrado, P0003 stock insuficiente, 22023 args inválidos.';

-- ============================================================================
-- PARTE 3: importar precios deja UNA fila en historial_precios, no dos
-- ============================================================================
-- El trigger de la 053 registra todo cambio de precio de inventario (sin
-- usuario ni motivo) y apply_precios_batch (149) inserta ademas su propia fila
-- (con usuario y motivo). Cada articulo de una importacion quedaba dos veces
-- en el historial. apply_precios_batch avisa con una variable de transaccion y
-- el trigger se saltea: queda solo la fila que dice quien y por que.

CREATE OR REPLACE FUNCTION registrar_cambio_precio()
RETURNS TRIGGER AS $$
BEGIN
  -- 427: apply_precios_batch ya escribe su fila, con usuario y motivo.
  IF current_setting('app.historial_precios_manual', true) = '1' THEN
    RETURN NEW;
  END IF;

  -- Solo registrar si realmente cambió algún precio
  IF (OLD.precio_compra IS DISTINCT FROM NEW.precio_compra) OR
     (OLD.precio_venta IS DISTINCT FROM NEW.precio_venta) THEN
    INSERT INTO historial_precios (
      inventario_id,
      precio_compra_anterior, precio_compra_nuevo,
      precio_venta_anterior, precio_venta_nuevo,
      organization_id
    ) VALUES (
      NEW.id,
      OLD.precio_compra, NEW.precio_compra,
      OLD.precio_venta, NEW.precio_venta,
      NEW.organization_id
    );
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION apply_precios_batch(
  p_organization_id  TEXT,
  p_user_id          TEXT,
  p_motivo           TEXT,
  p_updates          JSONB
) RETURNS JSONB AS $$
DECLARE
  v_update           JSONB;
  v_id               TEXT;
  v_compra_nuevo     NUMERIC;
  v_venta_nuevo      NUMERIC;
  v_compra_actual    NUMERIC;
  v_venta_actual     NUMERIC;
  v_patch_compra     NUMERIC;
  v_patch_venta      NUMERIC;
  v_cambia           BOOLEAN;
  v_motivo           TEXT;
  v_updated          INTEGER := 0;
  v_skipped          INTEGER := 0;
  v_not_found        TEXT[] := ARRAY[]::TEXT[];
BEGIN
  v_motivo := COALESCE(NULLIF(TRIM(p_motivo), ''), 'Importación de lista de precios');

  -- 427: el historial lo escribe esta funcion; el trigger registrar_cambio_precio
  -- se saltea mientras dure (variable local a la transaccion).
  PERFORM set_config('app.historial_precios_manual', '1', true);

  -- Procesar items en orden estable por id para evitar deadlocks cuando
  -- dos importaciones simultáneas tocan el mismo conjunto.
  FOR v_update IN
    SELECT value FROM jsonb_array_elements(p_updates) AS value
    ORDER BY value->>'id'
  LOOP
    v_id := v_update->>'id';
    v_compra_nuevo := NULLIF(v_update->>'precio_compra_nuevo', '')::NUMERIC;
    v_venta_nuevo  := NULLIF(v_update->>'precio_venta_nuevo', '')::NUMERIC;

    SELECT precio_compra, precio_venta
      INTO v_compra_actual, v_venta_actual
      FROM inventario
      WHERE id = v_id
        AND organization_id = p_organization_id
        AND deleted_at IS NULL
      FOR UPDATE;

    IF NOT FOUND THEN
      v_not_found := v_not_found || v_id;
      CONTINUE;
    END IF;

    v_patch_compra := NULL;
    v_patch_venta := NULL;
    v_cambia := FALSE;

    IF v_compra_nuevo IS NOT NULL AND v_compra_nuevo <> v_compra_actual THEN
      v_patch_compra := v_compra_nuevo;
      v_cambia := TRUE;
    END IF;

    IF v_venta_nuevo IS NOT NULL AND v_venta_nuevo <> v_venta_actual THEN
      v_patch_venta := v_venta_nuevo;
      v_cambia := TRUE;
    END IF;

    IF NOT v_cambia THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    UPDATE inventario
       SET precio_compra = COALESCE(v_patch_compra, precio_compra),
           precio_venta  = COALESCE(v_patch_venta, precio_venta),
           updated_at    = NOW()
     WHERE id = v_id;

    INSERT INTO historial_precios (
      inventario_id,
      precio_compra_anterior, precio_compra_nuevo,
      precio_venta_anterior,  precio_venta_nuevo,
      motivo, usuario_id, organization_id
    ) VALUES (
      v_id,
      CASE WHEN v_patch_compra IS NOT NULL THEN v_compra_actual ELSE NULL END,
      v_patch_compra,
      CASE WHEN v_patch_venta IS NOT NULL THEN v_venta_actual ELSE NULL END,
      v_patch_venta,
      v_motivo,
      p_user_id,
      p_organization_id
    );

    v_updated := v_updated + 1;
  END LOOP;

  -- 427: vuelve a dejar el trigger activo para el resto de la transaccion.
  PERFORM set_config('app.historial_precios_manual', '0', true);

  RETURN jsonb_build_object(
    'updated',  v_updated,
    'skipped',  v_skipped,
    'notFound', to_jsonb(v_not_found)
  );
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION apply_precios_batch(TEXT, TEXT, TEXT, JSONB) IS
  'Aplica lote de cambios de precios atómicamente: update inventario + insert historial_precios en una transacción. Items ajenos a la org se reportan en notFound. FOR UPDATE por fila para serializar con otros writes.';

-- ============================================================================
-- PARTE 4: "lotes por vencer" cuenta los dias con el dia de la organizacion
-- ============================================================================
-- CURRENT_DATE es el dia en UTC: en Argentina, de 21:00 a 24:00 ya es
-- "manana". En esa franja a cada lote le faltaba un dia menos y el que vence
-- hoy figuraba con -1. hoy_de_organizacion devuelve el dia segun
-- organizations.zona_horaria (032) y queda disponible para las demas funciones
-- que todavia usan CURRENT_DATE (ver "Pendientes" en el PR).

CREATE OR REPLACE FUNCTION hoy_de_organizacion(p_org_id TEXT)
RETURNS DATE AS $$
  SELECT (NOW() AT TIME ZONE COALESCE(
    (SELECT o.zona_horaria FROM organizations o WHERE o.id = p_org_id),
    'America/Argentina/Buenos_Aires'
  ))::DATE;
$$ LANGUAGE sql STABLE;

COMMENT ON FUNCTION hoy_de_organizacion(TEXT) IS
  'Fecha de hoy en la zona horaria de la organizacion (organizations.zona_horaria). Usar en vez de CURRENT_DATE, que es el dia en UTC. Migracion 427.';

REVOKE EXECUTE ON FUNCTION hoy_de_organizacion(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION hoy_de_organizacion(TEXT) TO service_role;

CREATE OR REPLACE FUNCTION lotes_proximos_vencer(
  p_organization_id    TEXT,
  p_dias_anticipacion  INTEGER DEFAULT 30
)
RETURNS TABLE (
  lote_id           TEXT,
  inventario_id     TEXT,
  codigo            TEXT,
  nombre            TEXT,
  numero_lote       TEXT,
  cantidad_actual   INTEGER,
  fecha_vencimiento DATE,
  dias_restantes    INTEGER,
  deposito_id       TEXT,
  deposito_nombre   TEXT,
  estado            TEXT
) AS $$
DECLARE
  -- 427: el dia de la organizacion, no el de UTC.
  v_hoy DATE := hoy_de_organizacion(p_organization_id);
BEGIN
  RETURN QUERY
  SELECT
    l.id,
    l.inventario_id,
    i.codigo,
    i.nombre,
    l.numero_lote,
    l.cantidad_actual,
    l.fecha_vencimiento,
    (l.fecha_vencimiento - v_hoy)::INTEGER AS dias_restantes,
    l.deposito_id,
    d.nombre AS deposito_nombre,
    l.estado
  FROM inventario_lotes l
  JOIN inventario i ON i.id = l.inventario_id
  LEFT JOIN depositos d ON d.id = l.deposito_id
  WHERE l.organization_id = p_organization_id
    AND l.estado = 'ACTIVO'
    AND l.fecha_vencimiento IS NOT NULL
    AND (l.fecha_vencimiento - v_hoy) <= GREATEST(p_dias_anticipacion, 0)
    AND i.deleted_at IS NULL
  ORDER BY l.fecha_vencimiento ASC NULLS LAST, i.nombre ASC;
END;
$$ LANGUAGE plpgsql STABLE;

COMMENT ON FUNCTION lotes_proximos_vencer(TEXT, INTEGER) IS
  'Lotes ACTIVO cuyo vencimiento cae dentro de p_dias_anticipacion (incluye ya vencidos: dias_restantes negativo).';
