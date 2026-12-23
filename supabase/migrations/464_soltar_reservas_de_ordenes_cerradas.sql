-- 464: suelta las reservas que quedaron tomadas por órdenes ya cerradas.
--
-- Son 34 reservas (37 unidades) de 13 talleres, elegidas una por una el 2026-12-23: órdenes
-- entregadas cuyo stock el taller ya había ajustado a mano, órdenes eliminadas y dos
-- presupuestos de órdenes entregadas. La unidad figuraba reservada sin que nadie la
-- esperara, y no se podía vender ni cargar en otra orden.
--
-- Eso no cambia el stock: solo baja lo reservado. Quedan afuera los productos archivados.
--
-- Aparte va un caso que sí lo cambia: en la orden CEL550 de un taller el repuesto se
-- cargó y se quitó con la orden ya entregada, y se "devolvió" una unidad que nunca se
-- había descontado. Se registra la salida que faltaba: stock 3 -> 2 y reserva 1 -> 0.
--
-- La causa se arregla en la 463.
--
-- Al aplicar se vuelve a comprobar cada caso, y nunca suelta lo que necesitan las
-- órdenes abiertas ni los presupuestos vigentes. Se puede correr dos veces.
-- Rollback: rollback/464_rollback.sql.

SET LOCAL lock_timeout = '3s';

DO $$
DECLARE
  r       RECORD;
  v_stock INTEGER;
  v_res   INTEGER;
  v_uso   INTEGER;
  v_toma  INTEGER;
  v_dep   TEXT;
  v_n_dep INTEGER;
  v_n     INTEGER := 0;
BEGIN
  FOR r IN
    SELECT p.ref, p.inv, p.tipo, p.pendiente, i.organization_id,
           (SELECT MIN(ro.deposito_id) FROM repuestos_orden ro WHERE ro.orden_id = p.ref AND ro.inventario_id = p.inv) AS deposito
      FROM (
        SELECT v.ref, v.inv, mi.referencia_tipo AS tipo,
               SUM(CASE WHEN mi.tipo = 'RESERVA' THEN mi.cantidad ELSE -mi.cantidad END)::INTEGER AS pendiente
          FROM (VALUES
      ('c6a220ad9106f611eec23f23c', 'c6a220a80e36a68e3ce9edef2'),
      ('c6a1f706677ff556ec4f2caca', 'c6a178637f58d167280c6b9aa'),
      ('c6a1a24fe2ae8bd98de97ade8', 'c6a178637f58d167280c6b9aa'),
      ('c6b04ada5ac9b7317bcc936d9', 'c6ab84917e59c604fc3c1335c'),
      ('c69e6973af21d679289a7fd73', 'c69b457bb908306b5288aaef4'),
      ('c69e6973af21d679289a7fd73', 'c69b7219028419b70c650d4e4'),
      ('c69e7ecaea26040090c1d7a68', 'c69e6d8a1550c4289c7091b15'),
      ('c6a6270f4e741bd92ec636f0a', 'c6a62373ed7bca2beebd0b9cb'),
      ('c6a6270f4e741bd92ec636f0a', 'c6a60f5e11f9b5a48b7e78b7e'),
      ('c6b0e35ea5dc4bb3133edab2b', 'c6b0e349f0b38e5a7c381c053'),
      ('c6a08b5bc9f09b18ce7bdc6eb', 'c6a0a170e400c950e3f0e46d1'),
      ('c6a160a8e6c3cd353ae49cc23', 'c6a1499c8503a43feb16330bf'),
      ('c6a160bd36bc8308678f2aa59', 'c6a149b9655ea8d014862759f'),
      ('c6aa1622a8023c3043903f371', 'c6a149a695d26e357d439c44c'),
      ('c6a87482d310d2394d552538f', 'c6a8747f06cfebbb345fcdede'),
      ('c6a219d5a3405747129012004', 'c6a027d699be1085e05457443'),
      ('c6a26cfb806fd0d6aaac45c7f', 'c6a027eb9e4b7a6d5376958fd'),
      ('c6a7cdeed41fbc99452ca50de', 'c6a751122f1a04bedda5d56ad'),
      ('c6a7e38ed882c5bbf73496cc0', 'c6a75112293c2b5720eda695e'),
      ('c6a8463c67aacec96aad8e5bf', 'c6a75112228fba2ca2e02254c'),
      ('c6a8d97201449346684f0ba22', 'c6a7511223f4a7765f906d3d4'),
      ('c6a90b4c141a660e9f8b88ff4', 'c6a751122f7868ccfd0c38b8c'),
      ('c6a96f50320a18e5ed8386262', 'c6a7511229375b7d81068c977'),
      ('c6a99efb77aad4e99ab39ed79', 'c6a7511225f4ed0171be36c4b'),
      ('c6a08ff49166075641ace0e84', 'c6a08f628295db011a5d48221'),
      ('c6ae3bedb210b152a42e47c5a', 'c69d0509a6c88a3e4c4884653'),
      ('c6a675e5b848d3ef6f4f31c56', 'c6a7266b5786b0fc68407482b'),
      ('c6a7cd9080c41b8e0d7c28d2a', 'c6a6f5cd1a6f00f8fa5348797'),
      ('c6a7e36265cfef7615aaaa113', 'c69d04f21824ea7c3c99fdc54'),
      ('c6a861ac9a6a1ad99817ff4f5', 'c6a6f632df570338432e70be1'),
      ('c6ab4189381fe69565637be13', 'c6a6f7b1071df292cbe5c80d3'),
      ('c6a31f8163bd19630f870c346', 'c6a31fd5a3af03ced44184c7a'),
      ('c6a7fcf110abd10a1c7e732c2', 'c6a80ae39641da9fe909693ff'),
      ('c6a7fcf110abd10a1c7e732c2', 'c6a80a87f667da1beec83845f')
          ) v(ref, inv)
          JOIN movimientos_inventario mi
            ON mi.referencia_id = v.ref AND mi.inventario_id = v.inv
           AND mi.tipo IN ('RESERVA', 'LIBERACION_RESERVA') AND mi.referencia_tipo IN ('orden_servicio', 'COTIZACION')
         GROUP BY v.ref, v.inv, mi.referencia_tipo
      ) p
      JOIN inventario i ON i.id = p.inv AND i.deleted_at IS NULL
     WHERE p.pendiente > 0
       AND NOT EXISTS (
         SELECT 1 FROM ordenes_servicio o
          WHERE o.id = COALESCE((SELECT c.orden_id FROM cotizaciones c WHERE c.id = p.ref), p.ref)
            AND o.estado::text NOT LIKE 'ENTREGADO%' AND o.estado::text <> 'CANCELADO')
       AND NOT EXISTS (
         SELECT 1 FROM movimientos_inventario s
          WHERE s.inventario_id = p.inv AND s.referencia_id = p.ref AND s.tipo::text = 'SALIDA')
     ORDER BY p.inv, p.ref
  LOOP
    SELECT stock, stock_reservado INTO v_stock, v_res FROM inventario WHERE id = r.inv FOR UPDATE;

    SELECT COALESCE((SELECT SUM(ro.cantidad) FROM repuestos_orden ro JOIN ordenes_servicio o ON o.id = ro.orden_id
                      WHERE ro.inventario_id = r.inv AND o.estado::text NOT LIKE 'ENTREGADO%' AND o.estado::text <> 'CANCELADO'), 0)
         + COALESCE((SELECT SUM(q.cantidad) FROM cotizaciones c CROSS JOIN LATERAL reserva_cotizacion_pendiente(c.id) q
                      WHERE c.organization_id = r.organization_id AND q.inventario_id = r.inv AND c.id <> r.ref), 0)
      INTO v_uso;

    v_toma := LEAST(r.pendiente, v_res - v_uso);
    CONTINUE WHEN v_toma <= 0;

    UPDATE inventario SET stock_reservado = stock_reservado - v_toma WHERE id = r.inv;
    -- En algunos productos el depósito ya tenía menos reservado que el total: ahí
    -- se baja solo lo que sobra, para que queden iguales.
    SELECT COALESCE(SUM(d.stock_reservado), 0) - (v_res - v_toma) INTO v_n_dep
      FROM inventario_depositos d WHERE d.inventario_id = r.inv;
    v_dep := liberar_reserva_deposito(r.inv, r.organization_id, r.deposito, GREATEST(v_n_dep, 0));

    INSERT INTO movimientos_inventario (
      inventario_id, tipo, cantidad, stock_anterior, stock_posterior,
      referencia_id, referencia_tipo, observaciones, organization_id, deposito_id
    ) VALUES (
      r.inv, 'LIBERACION_RESERVA', v_toma, v_stock, v_stock,
      r.ref, r.tipo, 'Corrección 464: reserva de una orden ya cerrada', r.organization_id, v_dep
    );
    v_n := v_n + 1;
  END LOOP;
  RAISE NOTICE '464: % reservas soltadas', v_n;
END $$;

DO $$
DECLARE
  v_unico CONSTANT TEXT := 'c6a75112207dabb04fc1d217f';
  v_orden CONSTANT TEXT := 'c6ad7de9cf87c54c9245117e1';
  v_inv   inventario%ROWTYPE;
  v_dep   TEXT;
BEGIN
  SELECT * INTO v_inv FROM inventario WHERE id = v_unico FOR UPDATE;
  -- Si el taller lo tocó en el medio (conteo, salida de la orden), no se hace nada.
  IF NOT FOUND OR v_inv.stock < 1 OR v_inv.stock_reservado < 1 OR EXISTS (
    SELECT 1 FROM movimientos_inventario m WHERE m.inventario_id = v_unico
      AND (m.tipo::text = 'AJUSTE' OR (m.tipo::text = 'SALIDA' AND m.referencia_id = v_orden))
  ) THEN
    RETURN;
  END IF;

  SELECT deposito_id INTO v_dep FROM inventario_depositos
   WHERE inventario_id = v_unico AND stock > 0 AND stock_reservado > 0
   ORDER BY deposito_id LIMIT 1;
  IF v_dep IS NULL THEN RETURN; END IF;

  UPDATE inventario SET stock = stock - 1, stock_reservado = stock_reservado - 1 WHERE id = v_unico;
  UPDATE inventario_depositos SET stock = stock - 1, stock_reservado = stock_reservado - 1, updated_at = NOW()
   WHERE inventario_id = v_unico AND deposito_id = v_dep;
  INSERT INTO movimientos_inventario (
    inventario_id, tipo, cantidad, stock_anterior, stock_posterior,
    referencia_id, referencia_tipo, observaciones, organization_id, deposito_id
  ) VALUES (
    v_unico, 'SALIDA', 1, v_inv.stock, v_inv.stock - 1, v_orden, 'orden_servicio',
    'Corrección 464: salida que faltaba registrar', v_inv.organization_id, v_dep
  );
END $$;
