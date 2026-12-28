-- Verification of 455 (multimoneda S7): "Cambiar cotizacion" of a presupuesto, the rate an order
-- inherits from it, and the cost snapshot of foreign items.
--
-- Run AFTER 455 is applied:  node scripts/db-run.mjs supabase/migrations/verify/455_probes.sql
-- (no --apply: the file opens its own transaction and always ends in ROLLBACK).
--
-- Only data created: one scratch organization (org-probe-455) with one user, one client, two
-- products, one order and five presupuestos. Everything is rolled back.
-- Green = esperado equals obtenido.

BEGIN;

CREATE TEMP TABLE _r (orden INT, probe TEXT, esperado TEXT, obtenido TEXT);
CREATE TEMP TABLE _s (k TEXT PRIMARY KEY, v TEXT);

CREATE FUNCTION pg_temp.s(p_k TEXT) RETURNS TEXT LANGUAGE sql AS $$ SELECT v FROM _s WHERE k = p_k $$;
CREATE FUNCTION pg_temp.n(p NUMERIC) RETURNS TEXT LANGUAGE sql AS $$
  SELECT COALESCE(trim_scale(p)::TEXT, 'NULL')
$$;

-- tipo_cambio | fuente | subtotal | iva | total of a presupuesto.
CREATE FUNCTION pg_temp.cot(p_k TEXT) RETURNS TEXT LANGUAGE sql AS $$
  SELECT pg_temp.n(tipo_cambio) || '|' || COALESCE(tipo_cambio_fuente, 'NULL') || '|' || pg_temp.n(subtotal) || '|' ||
         pg_temp.n(iva) || '|' || pg_temp.n(total)
  FROM cotizaciones WHERE id = pg_temp.s(p_k)
$$;
CREATE FUNCTION pg_temp.lineas(p_k TEXT, p_tc NUMERIC) RETURNS JSONB LANGUAGE sql AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', id, 'precio_local', precio_origen * p_tc)), '[]'::jsonb)
    FROM items_cotizacion WHERE cotizacion_id = pg_temp.s(p_k) AND moneda_origen IS NOT NULL
$$;
CREATE FUNCTION pg_temp.recot(p_k TEXT, p_ant NUMERIC, p_nue NUMERIC, p_modo TEXT, p_motivo TEXT, p_lineas JSONB)
RETURNS JSON LANGUAGE sql AS $$
  SELECT recotizar_cotizacion(pg_temp.s(p_k), 'org-probe-455', p_ant, p_nue, 'BLUE', p_modo, p_motivo, 'usr-probe-455', p_lineas)
$$;

-- ── Fixture ────────────────────────────────────────────────────────────────
INSERT INTO organizations (id, nombre, nombre_mostrar, slug)
VALUES ('org-probe-455', 'Probe 455', 'Probe 455', 'probe-455-' || substr(md5(random()::text), 1, 8));

INSERT INTO users (id, organization_id, sucursal_id, email, nombre, password, rol)
VALUES ('usr-probe-455', 'org-probe-455',
        (SELECT id FROM sucursales WHERE organization_id = 'org-probe-455' AND principal),
        'admin@probe-455.invalid', 'Probe 455', 'x', 'ADMIN');

DO $$
DECLARE v_id TEXT; v_cli TEXT; v_suc TEXT; v_k TEXT;
BEGIN
  v_suc := (SELECT id FROM sucursales WHERE organization_id = 'org-probe-455' AND principal);
  INSERT INTO inventario (organization_id, codigo, nombre, categoria, precio_compra, stock, stock_reservado, precio_venta)
  VALUES ('org-probe-455', 'PROBE-455-L', 'PROBE-455 L', 'PROBE', 500, 50, 0, 1000) RETURNING id INTO v_id;
  INSERT INTO _s VALUES ('L', v_id);
  INSERT INTO inventario (organization_id, codigo, nombre, categoria, precio_compra, stock, stock_reservado, precio_venta, moneda)
  VALUES ('org-probe-455', 'PROBE-455-U', 'PROBE-455 U', 'PROBE', 6, 50, 0, 10, 'USD') RETURNING id INTO v_id;
  INSERT INTO _s VALUES ('U', v_id);
  INSERT INTO clientes (organization_id, nombre, telefono) VALUES ('org-probe-455', 'Cliente 455', '000') RETURNING id INTO v_cli;
  INSERT INTO ordenes_servicio (numero_orden, cliente_id, organization_id, sucursal_id, dispositivo, problema_reportado, estado)
  VALUES (945501, v_cli, 'org-probe-455', v_suc, 'Equipo 455', 'Probe', 'RECIBIDO') RETURNING id INTO v_id;
  INSERT INTO _s VALUES ('o', v_id);

  -- a: standalone; b: linked to the order; c: only local lines; d: accepted by the snapshot probes;
  -- e: born ACEPTADA (line inserted afterwards).
  FOREACH v_k IN ARRAY ARRAY['a', 'b', 'c', 'd', 'e'] LOOP
    INSERT INTO cotizaciones (numero_cotizacion, organization_id, cliente_id, orden_id, tipo, estado, subtotal, iva, total,
                              iva_porcentaje, descuento_global_tipo, descuento_global_valor, tipo_cambio, tipo_cambio_fuente)
    VALUES ('PROBE-455-' || v_k, 'org-probe-455', v_cli, CASE WHEN v_k = 'b' THEN pg_temp.s('o') END,
            CASE WHEN v_k = 'b' THEN 'ORDEN' ELSE 'PRESUPUESTO' END,
            (CASE WHEN v_k = 'e' THEN 'ACEPTADA' ELSE 'BORRADOR' END)::estado_cotizacion,
            0, 0, 0, CASE WHEN v_k = 'a' THEN 21 ELSE 0 END, 'porcentaje', CASE WHEN v_k = 'a' THEN 10 ELSE 0 END,
            CASE WHEN v_k = 'c' THEN NULL ELSE 1700 END, CASE WHEN v_k = 'c' THEN NULL ELSE 'BLUE' END)
    RETURNING id INTO v_id;
    INSERT INTO _s VALUES (v_k, v_id);
  END LOOP;

  INSERT INTO items_cotizacion (cotizacion_id, descripcion, cantidad, precio_unitario, subtotal, descuento_tipo, descuento_valor, costo_unitario, moneda_origen, precio_origen, tipo_cambio) VALUES
    (pg_temp.s('a'), 'USD con descuento', 2, 17000, 30600, 'porcentaje', 10, 10200, 'USD', 10, 1700),
    (pg_temp.s('a'), 'USD con descuento fijo', 1, 8500, 8000, 'fijo', 500, NULL, 'USD', 5, 1700),
    (pg_temp.s('a'), 'Local', 1, 1000, 1000, 'porcentaje', 0, NULL, NULL, NULL, NULL),
    (pg_temp.s('b'), 'USD', 1, 17000, 17000, 'porcentaje', 0, NULL, 'USD', 10, 1700),
    (pg_temp.s('c'), 'Local', 1, 1000, 1000, 'porcentaje', 0, NULL, NULL, NULL, NULL);
END $$;

-- ── Shape ──────────────────────────────────────────────────────────────────
INSERT INTO _r SELECT 1, 'una sola firma por funcion (args) y solo service_role ejecuta',
  'asegurar_tipo_cambio_orden:1:3:f:t recotizar_cotizacion:1:9:f:t',
  string_agg(proname || ':' || c || ':' || a || ':' || x || ':' || y, ' ' ORDER BY proname)
  FROM (SELECT p.proname, count(*)::TEXT AS c, max(p.pronargs)::TEXT AS a,
               CASE WHEN bool_or(has_function_privilege('authenticated', p.oid, 'EXECUTE')
                              OR has_function_privilege('anon', p.oid, 'EXECUTE')) THEN 't' ELSE 'f' END AS x,
               CASE WHEN bool_and(has_function_privilege('service_role', p.oid, 'EXECUTE')) THEN 't' ELSE 'f' END AS y
          FROM pg_proc p
         WHERE p.pronamespace = 'public'::regnamespace
           AND p.proname IN ('asegurar_tipo_cambio_orden', 'recotizar_cotizacion')
         GROUP BY p.proname) f;

-- ── Cambiar cotizacion: rechazos ───────────────────────────────────────────
INSERT INTO _r SELECT 10, 'manual sin motivo', 'MOTIVO', pg_temp.recot('a', 1700, 1800, 'MANUAL', '  ', pg_temp.lineas('a', 1800))->>'code';
INSERT INTO _r SELECT 11, 'TC anterior equivocado, con la vigente', 'COTIZACION_PRESUPUESTO|1700',
  (SELECT (r->>'code') || '|' || pg_temp.n((r->>'tipo_cambio')::numeric)
     FROM (SELECT pg_temp.recot('a', 1650, 1800, 'HOY', NULL, pg_temp.lineas('a', 1800)) r) x);
INSERT INTO _r SELECT 12, 'falta una linea', 'LINEAS_CAMBIARON', pg_temp.recot('a', 1700, 1800, 'HOY', NULL, pg_temp.lineas('a', 1800) - 0)->>'code';
INSERT INTO _r SELECT 13, 'una linea repetida en vez de la otra', 'LINEAS_CAMBIARON',
  pg_temp.recot('a', 1700, 1800, 'HOY', NULL, jsonb_build_array(pg_temp.lineas('a', 1800)->0, pg_temp.lineas('a', 1800)->0))->>'code';
INSERT INTO _r SELECT 14, 'sin lineas en divisa', 'SIN_LINEAS', pg_temp.recot('c', NULL, 1800, 'HOY', NULL, '[]')->>'code';
INSERT INTO _r SELECT 15, 'modo desconocido', 'MODO', pg_temp.recot('a', 1700, 1800, 'X', NULL, pg_temp.lineas('a', 1800))->>'code';
INSERT INTO _r SELECT 16, 'cotizacion cero', 'COTIZACION_INVALIDA', pg_temp.recot('a', 1700, 0, 'HOY', NULL, pg_temp.lineas('a', 1800))->>'code';
INSERT INTO _r SELECT 17, 'otra organizacion', 'NO_ENCONTRADA',
  recotizar_cotizacion(pg_temp.s('a'), 'otra-org', 1700, 1800, 'BLUE', 'HOY', NULL, 'usr-probe-455', pg_temp.lineas('a', 1800))->>'code';
INSERT INTO _r SELECT 18, 'los rechazos no tocaron nada', '1700|BLUE|0|0|0', pg_temp.cot('a');

-- ── Cambiar cotizacion: exito ──────────────────────────────────────────────
-- 2 x 18000 - 10% = 32400; 9000 - 500 = 8500; 1000. Subtotal 41900; -10% = 37710; IVA 21% = 7919.10.
INSERT INTO _s SELECT 'r20', pg_temp.recot('a', 1700, 1800, 'HOY', NULL, pg_temp.lineas('a', 1800))::text;
INSERT INTO _r SELECT 20, 'del dia: responde total nuevo y lineas', 'true|45629.1|2',
  (pg_temp.s('r20')::json->>'success') || '|' || pg_temp.n((pg_temp.s('r20')::json->>'totalNuevo')::numeric) || '|' || (pg_temp.s('r20')::json->>'lineas');
INSERT INTO _r SELECT 21, 'cabecera recalculada', '1800|BLUE|41900|7919.1|45629.1', pg_temp.cot('a');
INSERT INTO _r SELECT 22, 'lineas: precio, subtotal, origen, TC; local y costo intactos',
  'Local:1000:1000:NULL:NULL:NULL USD con descuento:18000:32400:10:1800:10200 USD con descuento fijo:9000:8500:5:1800:NULL',
  (SELECT string_agg(descripcion || ':' || pg_temp.n(precio_unitario) || ':' || pg_temp.n(subtotal) || ':' || pg_temp.n(precio_origen) || ':' ||
                     pg_temp.n(tipo_cambio) || ':' || pg_temp.n(costo_unitario), ' ' ORDER BY descripcion COLLATE "C")
     FROM items_cotizacion WHERE cotizacion_id = pg_temp.s('a'));
INSERT INTO _r SELECT 23, 'recotizaciones', 'COTIZACION|HOY|1700|1800|2|usr-probe-455',
  (SELECT documento_tipo || '|' || modo || '|' || pg_temp.n(tipo_cambio_anterior) || '|' || pg_temp.n(tipo_cambio_nuevo) || '|' || lineas_afectadas || '|' || usuario_id
     FROM recotizaciones WHERE documento_id = pg_temp.s('a'));

INSERT INTO _s SELECT 'r25', pg_temp.recot('b', 1700, 1750, 'MANUAL', 'Pactada', pg_temp.lineas('b', 1750))->>'success';
INSERT INTO _r SELECT 25, 'vinculado a una orden: el monto de la orden sigue al presupuesto; la cotizacion de la orden no', 'true|17500|17500|NULL|1',
  pg_temp.s('r25') || '|' || (SELECT pg_temp.n(presupuesto) || '|' || pg_temp.n(costo_final) || '|' || pg_temp.n(tipo_cambio) FROM ordenes_servicio WHERE id = pg_temp.s('o'))
  || '|' || (SELECT count(*) FROM orden_eventos WHERE orden_id = pg_temp.s('o') AND tipo = 'COTIZACION_CAMBIADA');

UPDATE cotizaciones SET estado = 'RECHAZADA' WHERE id = pg_temp.s('a');
INSERT INTO _r SELECT 26, 'rechazada: ESTADO', 'ESTADO', pg_temp.recot('a', 1800, 1900, 'HOY', NULL, pg_temp.lineas('a', 1900))->>'code';

-- ── La orden hereda la cotizacion ──────────────────────────────────────────
UPDATE ordenes_servicio SET tipo_cambio = 1750, tipo_cambio_fuente = 'BLUE' WHERE id = pg_temp.s('o');
INSERT INTO _s SELECT 'r30', COALESCE(asegurar_tipo_cambio_orden(pg_temp.s('o'), 1900, 'BLUE')->>'code', 'ok');
INSERT INTO _r SELECT 30, 'presupuesto vinculado pero no convertido: no ata, la linea fija la del dia', 'ok|1900',
  pg_temp.s('r30') || '|' || (SELECT pg_temp.n(tipo_cambio) FROM ordenes_servicio WHERE id = pg_temp.s('o'));
UPDATE ordenes_servicio SET tipo_cambio = 1750 WHERE id = pg_temp.s('o');
UPDATE cotizaciones SET convertida_a_orden_id = pg_temp.s('o') WHERE id = pg_temp.s('b');
INSERT INTO _s SELECT 'r31', COALESCE(asegurar_tipo_cambio_orden(pg_temp.s('o'), 1900, 'BLUE')->>'code', 'ok');
INSERT INTO _r SELECT 31, 'orden nacida del presupuesto: la del dia se rechaza y la heredada queda', 'COTIZACION_ORDEN|1750',
  pg_temp.s('r31') || '|' || (SELECT pg_temp.n(tipo_cambio) FROM ordenes_servicio WHERE id = pg_temp.s('o'));
INSERT INTO _r SELECT 32, 'orden nacida del presupuesto: la heredada entra', 'ok',
  COALESCE(asegurar_tipo_cambio_orden(pg_temp.s('o'), 1750, 'BLUE')->>'code', 'ok');

-- ── Snapshot del costo al aceptar ──────────────────────────────────────────
INSERT INTO items_cotizacion (cotizacion_id, descripcion, cantidad, precio_unitario, subtotal, inventario_id, moneda_origen, precio_origen, tipo_cambio) VALUES
  (pg_temp.s('d'), '1 local', 1, 1000, 1000, pg_temp.s('L'), NULL, NULL, NULL),
  (pg_temp.s('d'), '2 usd con foto', 1, 17000, 17000, pg_temp.s('U'), 'USD', 10, 1700),
  (pg_temp.s('d'), '3 usd sin foto', 1, 17000, 17000, pg_temp.s('U'), NULL, NULL, NULL);
UPDATE cotizaciones SET estado = 'ACEPTADA' WHERE id = pg_temp.s('d');
INSERT INTO _r SELECT 40, 'al aceptar: local 500, USD 6 x 1700, sin foto NULL', '500|10200|NULL',
  (SELECT string_agg(pg_temp.n(costo_unitario), '|' ORDER BY descripcion) FROM items_cotizacion WHERE cotizacion_id = pg_temp.s('d'));
INSERT INTO items_cotizacion (cotizacion_id, descripcion, cantidad, precio_unitario, subtotal, inventario_id, moneda_origen, precio_origen, tipo_cambio) VALUES
  (pg_temp.s('e'), '1 local', 1, 1000, 1000, pg_temp.s('L'), NULL, NULL, NULL),
  (pg_temp.s('e'), '2 usd con foto', 1, 17000, 17000, pg_temp.s('U'), 'USD', 10, 1700),
  (pg_temp.s('e'), '3 usd sin foto', 1, 17000, 17000, pg_temp.s('U'), NULL, NULL, NULL);
INSERT INTO _r SELECT 41, 'linea nueva en una ACEPTADA: misma regla', '500|10200|NULL',
  (SELECT string_agg(pg_temp.n(costo_unitario), '|' ORDER BY descripcion) FROM items_cotizacion WHERE cotizacion_id = pg_temp.s('e'));

-- ── Herencia al vender (REQ-5.4): lo que manda /convertir-venta ───────────
-- El presupuesto d (ACEPTADA, TC 1700) se vende tal cual; la linea conserva foto, importe y costo.
INSERT INTO inventario_depositos (inventario_id, deposito_id, stock, stock_reservado, organization_id)
VALUES (pg_temp.s('U'), get_deposito_principal('org-probe-455'), 50, 0, 'org-probe-455')
ON CONFLICT (inventario_id, deposito_id) DO UPDATE SET stock = 50, stock_reservado = 0;
INSERT INTO _s SELECT 'v', convertir_cotizacion_venta_atomica(
  p_org_id := 'org-probe-455', p_vendedor_id := 'usr-probe-455', p_cliente_id := NULL, p_cliente_nombre := 'Probe',
  p_cliente_telefono := NULL, p_subtotal := 17000, p_descuento := 0, p_tipo_descuento := 'MONTO', p_porcentaje_descuento := 0,
  p_total := 17000, p_metodo_pago := 'EFECTIVO', p_observaciones := 'Probe', p_numero_referencia := NULL, p_cuotas := NULL,
  p_recargo_porcentaje := NULL, p_monto_original := NULL,
  p_items := jsonb_build_array(jsonb_build_object('inventarioId', pg_temp.s('U'), 'descripcion', '2 usd con foto', 'cantidad', 1,
    'precioUnitario', 17000, 'diasGarantia', 0, 'descuento', 0, 'tipoDescuento', 'PORCENTAJE', 'porcentajeDescuento', 0,
    'costo', 10200, 'monedaOrigen', 'USD', 'precioOrigen', 10, 'tipoCambio', 1700, 'tipoCambioFuente', 'BLUE', 'costoUnitario', 10200)),
  p_sucursal_id := (SELECT id FROM sucursales WHERE organization_id = 'org-probe-455' AND principal),
  p_pagos := '[{"metodo":"EFECTIVO","monto":17000}]'::jsonb, p_idempotency_key := 'cotizacion:probe-455',
  p_cotizacion_id := pg_temp.s('d'))->>'ventaId';
INSERT INTO _r SELECT 50, 'venta convertida: cotizacion del presupuesto, foto, importe y costo', '1700|BLUE|17000|USD|10|1700|10200|t',
  (SELECT pg_temp.n(v.tipo_cambio) || '|' || v.tipo_cambio_fuente || '|' || pg_temp.n(i.precio_unitario) || '|' || i.moneda_origen || '|' ||
          pg_temp.n(i.precio_origen) || '|' || pg_temp.n(i.tipo_cambio) || '|' || pg_temp.n(i.costo_unitario_snapshot) || '|' ||
          (SELECT CASE WHEN venta_id = v.id THEN 't' ELSE 'f' END FROM cotizaciones WHERE id = pg_temp.s('d'))
     FROM ventas v JOIN items_venta i ON i.venta_id = v.id WHERE v.id = pg_temp.s('v'));

SELECT orden, probe, esperado, obtenido, CASE WHEN esperado = obtenido THEN 'OK' ELSE 'FALLA' END AS r
FROM _r ORDER BY orden, probe;

ROLLBACK;
