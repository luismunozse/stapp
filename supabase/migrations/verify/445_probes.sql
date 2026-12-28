-- Verificación de reclamos_venta_resolver (445).
--
-- Correr DESPUÉS de aplicar:  node scripts/db-run.mjs supabase/migrations/verify/445_probes.sql
-- (sin --apply: termina en ROLLBACK). Trabaja sobre una organización de prueba
-- que crea y deshace: no lee ni toca datos de ningún taller.
-- Resultado: UN select, todo en ok = true.

BEGIN;

CREATE TEMP TABLE _r (orden INT, probe TEXT, esperado TEXT, obtenido TEXT);

-- Corre una sentencia y devuelve el código del error ("CODIGO: texto"), u "OK".
CREATE FUNCTION pg_temp.codigo(p_sql TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN 'OK';
EXCEPTION WHEN OTHERS THEN
  RETURN split_part(SQLERRM, ':', 1);
END $$;

-- Vende y devuelve el id de la garantía de la línea.
CREATE FUNCTION pg_temp.vender(p_inv TEXT, p_cant INT, p_pagos JSONB) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE v JSONB; v_total NUMERIC := p_cant * 100;
BEGIN
  v := crear_venta_atomica(
    p_org_id => 'p445-org', p_vendedor_id => 'p445-user', p_cliente_id => 'p445-cli', p_cliente_nombre => 'Cliente de prueba',
    p_cliente_telefono => '1100000000', p_subtotal => v_total, p_descuento => 0, p_tipo_descuento => 'MONTO',
    p_porcentaje_descuento => 0, p_total => v_total, p_metodo_pago => 'EFECTIVO', p_observaciones => NULL,
    p_numero_referencia => NULL, p_cuotas => NULL, p_recargo_porcentaje => NULL, p_monto_original => NULL,
    p_items => jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('inventarioId', p_inv, 'descripcion', 'Producto', 'cantidad', p_cant,
      'precioUnitario', 100, 'diasGarantia', 90))),
    p_pagos => p_pagos, p_idempotency_key => NULL, p_deposito_id => NULL, p_sucursal_id => (SELECT id FROM sucursales WHERE organization_id = 'p445-org' AND principal));
  RETURN (SELECT id FROM garantias_venta WHERE venta_id = v->>'ventaId');
END $$;

CREATE FUNCTION pg_temp.reclamar(p_id TEXT, p_gv TEXT, p_cant INT DEFAULT 1, p_serie TEXT DEFAULT NULL) RETURNS VOID LANGUAGE sql AS $$
  INSERT INTO reclamos_garantia (id, garantia_venta_id, descripcion, causa, cantidad, serie_id)
  VALUES (p_id, p_gv, 'No enciende', 'MISMA_FALLA', p_cant, p_serie);
$$;

INSERT INTO organizations (id, nombre, slug) VALUES ('p445-org', 'Prueba 445', 'prueba-445-probe');
INSERT INTO sucursales (id, organization_id, nombre, principal) VALUES ('p445-suc', 'p445-org', 'Centro', TRUE) ON CONFLICT DO NOTHING;
INSERT INTO users (id, email, nombre, rol, organization_id) VALUES ('p445-user', 'probe445@example.com', 'Prueba', 'ADMIN', 'p445-org');
INSERT INTO clientes (id, nombre, telefono, organization_id) VALUES ('p445-cli', 'Cliente de prueba', '1100000000', 'p445-org');
INSERT INTO inventario (id, codigo, nombre, categoria, precio_compra, precio_venta, stock, organization_id, trackea_series) VALUES
  ('p445-a', 'P445A', 'Cable', 'OTROS', 60, 100, 10, 'p445-org', FALSE),
  ('p445-b', 'P445B', 'Teléfono', 'OTROS', 70, 100, 4, 'p445-org', TRUE);
INSERT INTO inventario_series (id, inventario_id, numero_serie, costo_unitario, organization_id, created_at) VALUES
  -- La venta toma las más viejas: SN1 y SN2.
  ('p445-s1', 'p445-b', 'SN1', 71, 'p445-org', NOW() - interval '4 days'), ('p445-s2', 'p445-b', 'SN2', 72, 'p445-org', NOW() - interval '3 days'),
  ('p445-s3', 'p445-b', 'SN3', 73, 'p445-org', NOW() - interval '2 days'), ('p445-s4', 'p445-b', 'SN4', 74, 'p445-org', NOW() - interval '1 day');

-- ── Producto sin serie, 3 unidades cobradas en efectivo ─────────────────────
CREATE TEMP TABLE _g (clave TEXT, gv TEXT);
INSERT INTO _g VALUES ('a', pg_temp.vender('p445-a', 3, '[{"metodo":"EFECTIVO","monto":300}]'));
SELECT pg_temp.reclamar('p445-r1', (SELECT gv FROM _g WHERE clave = 'a'));

INSERT INTO _r SELECT 1, 'otra organización no puede resolverlo', 'RECLAMO_NO_ENCONTRADO',
  pg_temp.codigo($q$SELECT resolver_reclamo_venta_cambio('otra-org', 'p445-r1', 'p445-user')$q$);
INSERT INTO _r SELECT 2, 'cambio: OK', 'OK', pg_temp.codigo($q$SELECT resolver_reclamo_venta_cambio('p445-org', 'p445-r1', 'p445-user', NULL, NULL, 'FALLA_REPUESTO')$q$);
INSERT INTO _r SELECT 3, 'segundo clic: no mueve nada', 'RECLAMO_YA_DECIDIDO',
  pg_temp.codigo($q$SELECT resolver_reclamo_venta_cambio('p445-org', 'p445-r1', 'p445-user')$q$);
INSERT INTO _r SELECT 4, 'stock total y por depósito: 10 - 3 vendidas - 1 cambio', '6/6',
  (SELECT stock FROM inventario WHERE id = 'p445-a')::text || '/' || (SELECT SUM(stock) FROM inventario_depositos WHERE inventario_id = 'p445-a')::text;
INSERT INTO _r SELECT 5, 'un movimiento SALIDA / CAMBIO_GARANTIA y una sola VENTA', '1/1',
  (SELECT count(*) FROM movimientos_inventario WHERE inventario_id = 'p445-a' AND tipo = 'SALIDA' AND referencia_tipo = 'CAMBIO_GARANTIA' AND referencia_id = 'p445-r1')::text
  || '/' || (SELECT count(*) FROM movimientos_inventario WHERE inventario_id = 'p445-a' AND tipo = 'VENTA')::text;
INSERT INTO _r SELECT 6, 'el cambio no crea ventas, pagos, devoluciones, caja ni cuenta corriente', '1/1/0/0/0',
  (SELECT count(*) FROM ventas WHERE organization_id = 'p445-org')::text || '/' ||
  (SELECT count(*) FROM pagos_venta p JOIN ventas v ON v.id = p.venta_id WHERE v.organization_id = 'p445-org')::text || '/' ||
  (SELECT count(*) FROM devoluciones_venta WHERE organization_id = 'p445-org')::text || '/' ||
  (SELECT count(*) FROM movimientos_caja WHERE organization_id = 'p445-org')::text || '/' ||
  (SELECT count(*) FROM cuenta_corriente WHERE organization_id = 'p445-org')::text;
INSERT INTO _r SELECT 7, 'reclamo resuelto, con costo y causa corregida', 'RESUELTO/CAMBIO/60.00/FALLA_REPUESTO/p445-user',
  concat_ws('/', estado, tipo_resolucion, costo_reemplazo, causa, decidido_por) FROM reclamos_garantia WHERE id = 'p445-r1';
INSERT INTO _r SELECT 8, 'la garantía sigue ACTIVA con el mismo vencimiento', 'ACTIVA/true',
  estado::text || '/' || (fecha_vencimiento::date = (fecha_inicio + interval '90 days')::date)::text FROM garantias_venta WHERE id = (SELECT gv FROM _g WHERE clave = 'a');

-- Reintegro de 1 de 3, en efectivo.
SELECT pg_temp.reclamar('p445-r2', (SELECT gv FROM _g WHERE clave = 'a'));
INSERT INTO _r SELECT 9, 'reintegro sin medio de reembolso', 'METODO_REQUERIDO',
  pg_temp.codigo($q$SELECT resolver_reclamo_venta_reintegro('p445-org', 'p445-r2', 'p445-user')$q$);
INSERT INTO _r SELECT 10, 'y no quedó nada a medias', '0/PENDIENTE',
  (SELECT count(*) FROM devoluciones_venta WHERE organization_id = 'p445-org')::text || '/' || (SELECT estado::text FROM reclamos_garantia WHERE id = 'p445-r2');
INSERT INTO _r SELECT 11, 'reintegro en efectivo: OK', 'OK',
  pg_temp.codigo($q$SELECT resolver_reclamo_venta_reintegro('p445-org', 'p445-r2', 'p445-user', NULL, 'EFECTIVO')$q$);
INSERT INTO _r SELECT 12, 'segundo clic en el reintegro', 'RECLAMO_YA_DECIDIDO',
  pg_temp.codigo($q$SELECT resolver_reclamo_venta_reintegro('p445-org', 'p445-r2', 'p445-user', NULL, 'EFECTIVO')$q$);
INSERT INTO _r SELECT 13, 'una devolución y un egreso de caja de 100, sin reponer stock', '1/100.00/1/100.00/6',
  (SELECT count(*) || '/' || SUM(monto_devolucion) FROM devoluciones_venta WHERE organization_id = 'p445-org') || '/' ||
  (SELECT count(*) || '/' || SUM(monto) FROM movimientos_caja WHERE organization_id = 'p445-org' AND tipo = 'EGRESO' AND origen = 'DEVOLUCION' AND NOT afecta_rentabilidad) || '/' ||
  (SELECT stock FROM inventario WHERE id = 'p445-a');
INSERT INTO _r SELECT 14, 'quedan unidades: la garantía sigue ACTIVA', 'ACTIVA', estado::text FROM garantias_venta WHERE id = (SELECT gv FROM _g WHERE clave = 'a');
INSERT INTO _r SELECT 15, 'el reclamo guarda la devolución', 'RESUELTO/REINTEGRO/true',
  r.estado::text || '/' || r.tipo_resolucion || '/' || (d.id IS NOT NULL)::text FROM reclamos_garantia r LEFT JOIN devoluciones_venta d ON d.id = r.devolucion_id WHERE r.id = 'p445-r2';

-- Las 2 que quedan, a cuenta corriente.
SELECT pg_temp.reclamar('p445-r3', (SELECT gv FROM _g WHERE clave = 'a'), 3);
INSERT INTO _r SELECT 16, 'no se reclama más de lo que le queda al cliente', 'UNIDAD_NO_DISPONIBLE',
  pg_temp.codigo($q$SELECT resolver_reclamo_venta_reintegro('p445-org', 'p445-r3', 'p445-user', NULL, 'CUENTA_CORRIENTE')$q$);
UPDATE reclamos_garantia SET cantidad = 2 WHERE id = 'p445-r3';
INSERT INTO _r SELECT 17, 'reintegro a cuenta corriente', 'OK',
  pg_temp.codigo($q$SELECT resolver_reclamo_venta_reintegro('p445-org', 'p445-r3', 'p445-user', NULL, 'CREDITO_TIENDA')$q$);
INSERT INTO _r SELECT 18, 'saldo a favor de 200, sin otro egreso de caja', '200.00/1',
  (SELECT saldo_cuenta FROM clientes WHERE id = 'p445-cli')::text || '/' || (SELECT count(*) FROM movimientos_caja WHERE organization_id = 'p445-org')::text;
INSERT INTO _r SELECT 19, 'línea 100% devuelta: garantía ANULADA', 'ANULADA', estado::text FROM garantias_venta WHERE id = (SELECT gv FROM _g WHERE clave = 'a');

-- ── Producto con serie ──────────────────────────────────────────────────────
INSERT INTO _g VALUES ('b', pg_temp.vender('p445-b', 2, '[{"metodo":"EFECTIVO","monto":200}]'));
SELECT pg_temp.reclamar('p445-r4', (SELECT gv FROM _g WHERE clave = 'b'));
INSERT INTO _r SELECT 20, 'sin decir qué serie falló', 'SERIE_REQUERIDA',
  pg_temp.codigo($q$SELECT resolver_reclamo_venta_cambio('p445-org', 'p445-r4', 'p445-user', NULL, 'p445-s3')$q$);
INSERT INTO _r SELECT 21, 'una serie que no es de la venta', 'SERIE_INVALIDA',
  pg_temp.codigo($q$SELECT resolver_reclamo_venta_cambio('p445-org', 'p445-r4', 'p445-user', 'p445-s4', 'p445-s3')$q$);
INSERT INTO _r SELECT 22, 'sin serie de reemplazo', 'SERIE_REEMPLAZO_REQUERIDA',
  pg_temp.codigo($q$SELECT resolver_reclamo_venta_cambio('p445-org', 'p445-r4', 'p445-user', 'p445-s1')$q$);
INSERT INTO _r SELECT 23, 'una serie de reemplazo ya vendida', 'SERIE_REEMPLAZO_INVALIDA',
  pg_temp.codigo($q$SELECT resolver_reclamo_venta_cambio('p445-org', 'p445-r4', 'p445-user', 'p445-s1', 'p445-s2')$q$);
INSERT INTO _r SELECT 24, 'cambio con serie: OK', 'OK',
  pg_temp.codigo($q$SELECT resolver_reclamo_venta_cambio('p445-org', 'p445-r4', 'p445-user', 'p445-s1', 'p445-s3')$q$);
INSERT INTO _r SELECT 25, 'series: fallada DEVUELTO, nueva en la venta con el vencimiento original', 'DEVUELTO/GARANTIA_ACTIVA/true/true',
  (SELECT estado FROM inventario_series WHERE id = 'p445-s1') || '/' || n.estado || '/' || (n.venta_id = gv.venta_id)::text || '/' ||
  (n.fecha_garantia_vence = vg.dia_vencimiento)::text
  FROM inventario_series n, garantias_venta gv JOIN v_garantias vg ON vg.id = gv.id
 WHERE n.id = 'p445-s3' AND gv.id = (SELECT gv FROM _g WHERE clave = 'b');
INSERT INTO _r SELECT 26, 'v_garantias muestra la serie nueva y no la reemplazada', 'SN2 SN3', serie FROM v_garantias WHERE id = (SELECT gv FROM _g WHERE clave = 'b');
INSERT INTO _r SELECT 27, 'costo del cambio: el de la serie entregada', '73.00', costo_reemplazo::text FROM reclamos_garantia WHERE id = 'p445-r4';
INSERT INTO _r SELECT 28, 'stock 4 - 2 - 1', '1', stock::text FROM inventario WHERE id = 'p445-b';

-- El reintegro devuelve la serie EXACTA (SN3 tiene fecha_venta más nueva).
SELECT pg_temp.reclamar('p445-r5', (SELECT gv FROM _g WHERE clave = 'b'), 1, 'p445-s2');
UPDATE inventario_series SET fecha_venta = NOW() + interval '1 minute' WHERE id = 'p445-s3';
INSERT INTO _r SELECT 29, 'reintegro con serie: OK', 'OK',
  pg_temp.codigo($q$SELECT resolver_reclamo_venta_reintegro('p445-org', 'p445-r5', 'p445-user', NULL, 'TRANSFERENCIA')$q$);
INSERT INTO _r SELECT 30, 'devolvió SN2 y no SN3', 'DEVUELTO/GARANTIA_ACTIVA',
  (SELECT estado FROM inventario_series WHERE id = 'p445-s2') || '/' || (SELECT estado FROM inventario_series WHERE id = 'p445-s3');

-- ── Cambio y después anulación de la venta ──────────────────────────────────
INSERT INTO _g VALUES ('c', pg_temp.vender('p445-a', 1, '[{"metodo":"EFECTIVO","monto":100}]'));
SELECT pg_temp.reclamar('p445-r6', (SELECT gv FROM _g WHERE clave = 'c'));
UPDATE inventario SET stock_reservado = stock WHERE id = 'p445-a';
INSERT INTO _r SELECT 31, 'lo reservado no se entrega', 'STOCK_INSUFICIENTE',
  pg_temp.codigo($q$SELECT resolver_reclamo_venta_cambio('p445-org', 'p445-r6', 'p445-user')$q$);
UPDATE inventario SET stock_reservado = 0 WHERE id = 'p445-a';
INSERT INTO _r SELECT 32, 'cambio antes de anular', 'OK', pg_temp.codigo($q$SELECT resolver_reclamo_venta_cambio('p445-org', 'p445-r6', 'p445-user')$q$);
UPDATE ventas SET estado = 'ANULADA' WHERE id = (SELECT venta_id FROM garantias_venta WHERE id = (SELECT gv FROM _g WHERE clave = 'c'));
INSERT INTO _r SELECT 33, 'anular repone lo vendido una vez: se pierde solo la fallada (6 - 1 - 1 + 1)', '5', stock::text FROM inventario WHERE id = 'p445-a';

-- ── Venta fiada: el reintegro descuenta la deuda y no saca plata de la caja ──
INSERT INTO _g VALUES ('d', pg_temp.vender('p445-a', 1, '[]'));
SELECT pg_temp.reclamar('p445-r7', (SELECT gv FROM _g WHERE clave = 'd'));
INSERT INTO _r SELECT 34, 'fiada: reintegro sin medio, nada para devolver', 'OK',
  pg_temp.codigo($q$SELECT resolver_reclamo_venta_reintegro('p445-org', 'p445-r7', 'p445-user')$q$);
INSERT INTO _r SELECT 35, 'fiada: saldo del cliente como antes de la venta y sin egreso nuevo', '200.00/1',
  (SELECT saldo_cuenta FROM clientes WHERE id = 'p445-cli')::text || '/' || (SELECT count(*) FROM movimientos_caja WHERE organization_id = 'p445-org')::text;

-- ── Devolución común con el reclamo abierto, y rechazo ──────────────────────
INSERT INTO _g VALUES ('e', pg_temp.vender('p445-a', 1, '[{"metodo":"EFECTIVO","monto":100}]'));
SELECT pg_temp.reclamar('p445-r8', (SELECT gv FROM _g WHERE clave = 'e'));
SELECT registrar_devolucion_atomica('p445-org', gv.venta_id, 'p445-user', NULL, 'x', NULL, 'TRANSFERENCIA', NULL,
  jsonb_build_array(jsonb_build_object('itemVentaId', gv.item_venta_id, 'cantidad', 1, 'restaurarStock', TRUE)))
  FROM garantias_venta gv WHERE gv.id = (SELECT gv FROM _g WHERE clave = 'e');
UPDATE reclamos_garantia SET estado = 'RECHAZADO', motivo_rechazo = 'x' WHERE id = 'p445-r8';
INSERT INTO _r SELECT 36, 'rechazar sobre una línea ya devuelta deja la garantía ANULADA', 'ANULADA/null',
  gv.estado::text || '/' || COALESCE(r.tipo_resolucion, 'null') FROM garantias_venta gv JOIN reclamos_garantia r ON r.garantia_venta_id = gv.id WHERE r.id = 'p445-r8';

-- ── Estructura ──────────────────────────────────────────────────────────────
INSERT INTO _r SELECT 40, 'aceptados y resueltos, todos con tipo', '0',
  count(*)::text FROM reclamos_garantia WHERE estado IN ('ACEPTADO', 'RESUELTO') AND tipo_resolucion IS NULL;
INSERT INTO _r SELECT 41, 'sin EXECUTE para anon ni authenticated', '0', count(*)::text
  FROM pg_proc p, (VALUES ('anon'), ('authenticated')) AS rol(nombre)
 WHERE p.pronamespace = 'public'::regnamespace
   AND p.proname IN ('tomar_reclamo_venta', 'resolver_reclamo_venta_cambio', 'resolver_reclamo_venta_reintegro', 'registrar_devolucion_nucleo')
   AND has_function_privilege(rol.nombre, p.oid, 'EXECUTE');
INSERT INTO _r SELECT 42, 'v_garantias con security_invoker y sin grants', 'true/0',
  (COALESCE(c.reloptions, '{}') @> ARRAY['security_invoker=true'])::text || '/' ||
  (SELECT count(*) FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name = 'v_garantias' AND grantee IN ('anon', 'authenticated', 'PUBLIC'))::text
  FROM pg_class c WHERE c.oid = 'public.v_garantias'::regclass;
INSERT INTO _r SELECT 43, 'restricciones validadas', '7', count(*)::text FROM pg_constraint
 WHERE convalidated AND conname IN ('reclamos_garantia_tipo_resolucion_check', 'reclamos_garantia_resolucion_por_origen',
   'reclamos_garantia_cantidad_check', 'reclamos_garantia_costo_reemplazo_check', 'reclamos_garantia_serie_id_fkey',
   'reclamos_garantia_serie_reemplazo_id_fkey', 'reclamos_garantia_devolucion_id_fkey');

SELECT orden, probe, esperado, obtenido, (esperado IS NOT DISTINCT FROM obtenido) AS ok FROM _r ORDER BY orden;

ROLLBACK;
