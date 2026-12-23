-- 462: descuenta repuestos que quedaron reservados en órdenes ya entregadas.
--
-- Hasta la 461, un repuesto cargado en una orden entregada (o una entrega que no
-- llegó a consumir su reserva) dejaba la unidad reservada para siempre: el stock
-- figuraba más alto que el real y la unidad no se podía usar.
--
-- Corrige 29 repuestos de 14 talleres, elegidos uno por uno el 2026-12-23. Cada
-- uno baja el stock y la reserva, y deja una SALIDA con la referencia de la orden.
-- Quedan afuera los productos archivados y los que el taller ya ajustó a mano
-- después de la entrega: descontarlos los bajaría dos veces.
--
-- Al aplicar se vuelve a comprobar cada caso: si desde entonces cambió (se ajustó,
-- se archivó, la orden se reabrió, ya tiene SALIDA) no se toca. Por eso también se
-- puede correr dos veces. Rollback: rollback/462_rollback.sql.

SET LOCAL lock_timeout = '3s';

DO $$
DECLARE
  r          RECORD;
  v_stock    INTEGER;
  v_res      INTEGER;
  v_dep      TEXT;
  v_n        INTEGER := 0;
BEGIN
  FOR r IN
    SELECT ro.id, ro.orden_id, ro.inventario_id, ro.cantidad, o.organization_id,
           COALESCE(ro.deposito_id, get_deposito_de_sucursal(o.sucursal_id)) AS deposito
      FROM repuestos_orden ro
      JOIN ordenes_servicio o ON o.id = ro.orden_id
      JOIN inventario i ON i.id = ro.inventario_id
     WHERE ro.id IN (
    'c69f3f7626a515fbd49740c03',
    'c6a06341a15f7da09ba937846',
    'c6a08fd26a1d1c9452017e526',
    'c6a1750d2f7bec71ab0472aea',
    'c6a23470652fb7080ef092a44',
    'c6a251a2352fe29394e3f16b4',
    'c6a28a05452f79536f021731f',
    'c6a29830cab1d916e93a3c29e',
    'c6a39301de0942858f5f1fde3',
    'c6a39307531493d12a0293fa9',
    'c6a3930fe78d46d1058d3cc04',
    'c6a3aa8924ee05f1ef26556dc',
    'c6a3abba46fcc4c3bd62016db',
    'c6a627199f81abda8a9d694a2',
    'c6a7b84d5843b950fca5ee088',
    'c6a918deb3fd7bbef17855540',
    'c6a988ccd587768647e19137d',
    'c6a988ce0a0b2ddbe544838d5',
    'c6a989d1293261fba1670f4a2',
    'c6aa1c87da6dd3565b8f8fd4f',
    'c6ab1bf42a70c4d9b22b844e6',
    'c6ad8cec8141b445a38c02049',
    'c6ad9217cc014a59deda950b0',
    'c6ae4b82f4385b3f10fafb311',
    'c6aee22d5d61504dbfb92664c',
    'c6aee22dd27727aa82113e2f0',
    'c6b06e1062bd9f71ba6725e70',
    'c6b06e14be47b1acd55959c05',
    'c6b23e87c2c106cab84f7b787'
     )
       AND o.estado::text LIKE 'ENTREGADO%'
       AND i.deleted_at IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM movimientos_inventario m
          WHERE m.inventario_id = ro.inventario_id AND m.referencia_id = ro.orden_id AND m.tipo::text = 'SALIDA')
       AND NOT EXISTS (
         SELECT 1 FROM movimientos_inventario m
          WHERE m.inventario_id = ro.inventario_id AND m.tipo::text = 'AJUSTE' AND m.created_at > o.fecha_entrega)
       AND COALESCE((SELECT sum(p.cantidad) FROM reserva_orden_pendiente(ro.orden_id) p
                      WHERE p.inventario_id = ro.inventario_id), 0) >= ro.cantidad
     ORDER BY ro.inventario_id, ro.id
  LOOP
    SELECT stock, stock_reservado INTO v_stock, v_res
      FROM inventario WHERE id = r.inventario_id FOR UPDATE;
    CONTINUE WHEN v_stock < r.cantidad OR v_res < r.cantidad;

    UPDATE inventario
       SET stock = stock - r.cantidad, stock_reservado = stock_reservado - r.cantidad
     WHERE id = r.inventario_id;

    v_dep := descontar_stock_deposito(r.inventario_id, r.organization_id, r.deposito, r.cantidad, false);
    PERFORM liberar_reserva_deposito(r.inventario_id, r.organization_id, v_dep, r.cantidad);

    INSERT INTO movimientos_inventario (
      inventario_id, tipo, cantidad, stock_anterior, stock_posterior,
      referencia_id, referencia_tipo, observaciones, organization_id, deposito_id
    ) VALUES (
      r.inventario_id, 'SALIDA', r.cantidad, v_stock, v_stock - r.cantidad,
      r.orden_id, 'orden_servicio', 'Corrección 462: repuesto de una orden ya entregada', r.organization_id, v_dep
    );
    v_n := v_n + 1;
  END LOOP;
  RAISE NOTICE '462: % repuestos corregidos', v_n;
END $$;
