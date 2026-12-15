-- Verification of 443 (multimoneda S6): repuestos y servicios en divisa en las ordenes, y
-- "Cambiar cotizacion".
--
-- Run AFTER 443 is applied:  node scripts/db-run.mjs supabase/migrations/verify/443_probes.sql
-- (no --apply: the file opens its own transaction and always ends in ROLLBACK).
--
-- Only data created: one scratch organization (org-probe-443) with its sucursal and deposito, one
-- user, one client, two products (L local, U in USD) and one order. Everything is rolled back.
-- Green = esperado equals obtenido.

BEGIN;

CREATE TEMP TABLE _r (orden INT, probe TEXT, esperado TEXT, obtenido TEXT);
CREATE TEMP TABLE _s (k TEXT PRIMARY KEY, v TEXT);

CREATE FUNCTION pg_temp.s(p_k TEXT) RETURNS TEXT LANGUAGE sql AS $$ SELECT v FROM _s WHERE k = p_k $$;
CREATE FUNCTION pg_temp.n(p NUMERIC) RETURNS TEXT LANGUAGE sql AS $$
  SELECT COALESCE(trim_scale(p)::TEXT, 'NULL')
$$;

-- tipo_cambio | fuente | presupuesto of the order.
CREATE FUNCTION pg_temp.orden() RETURNS TEXT LANGUAGE sql AS $$
  SELECT pg_temp.n(tipo_cambio) || '|' || COALESCE(tipo_cambio_fuente, 'NULL') || '|' || pg_temp.n(presupuesto)
  FROM ordenes_servicio WHERE id = pg_temp.s('o')
$$;

-- ── Fixture ────────────────────────────────────────────────────────────────
INSERT INTO organizations (id, nombre, nombre_mostrar, slug)
VALUES ('org-probe-443', 'Probe 443', 'Probe 443', 'probe-443-' || substr(md5(random()::text), 1, 8));

INSERT INTO users (id, organization_id, sucursal_id, email, nombre, password, rol)
VALUES ('usr-probe-443', 'org-probe-443',
        (SELECT id FROM sucursales WHERE organization_id = 'org-probe-443' AND principal),
        'admin@probe-443.invalid', 'Probe 443', 'x', 'ADMIN');

DO $$
DECLARE v_dep TEXT; v_id TEXT; v_cli TEXT; v_suc TEXT;
BEGIN
  v_suc := (SELECT id FROM sucursales WHERE organization_id = 'org-probe-443' AND principal);
  v_dep := get_deposito_principal('org-probe-443');

  INSERT INTO inventario (organization_id, codigo, nombre, categoria, precio_compra, stock, stock_reservado, precio_venta)
  VALUES ('org-probe-443', 'PROBE-443-L', 'PROBE-443 L', 'PROBE', 500, 50, 0, 1000) RETURNING id INTO v_id;
  INSERT INTO _s VALUES ('L', v_id);
  INSERT INTO inventario (organization_id, codigo, nombre, categoria, precio_compra, stock, stock_reservado, precio_venta, moneda)
  VALUES ('org-probe-443', 'PROBE-443-U', 'PROBE-443 U', 'PROBE', 6, 50, 0, 10, 'USD') RETURNING id INTO v_id;
  INSERT INTO _s VALUES ('U', v_id);
  INSERT INTO inventario_depositos (inventario_id, deposito_id, stock, stock_reservado, organization_id)
  SELECT v, v_dep, 50, 0, 'org-probe-443' FROM _s WHERE k IN ('L', 'U')
  ON CONFLICT (inventario_id, deposito_id) DO UPDATE SET stock = 50, stock_reservado = 0;

  INSERT INTO clientes (organization_id, nombre, telefono) VALUES ('org-probe-443', 'Cliente 443', '000') RETURNING id INTO v_cli;
  INSERT INTO ordenes_servicio (numero_orden, cliente_id, organization_id, sucursal_id, dispositivo, problema_reportado, estado)
  VALUES (944301, v_cli, 'org-probe-443', v_suc, 'Equipo 443', 'Probe', 'RECIBIDO') RETURNING id INTO v_id;
  INSERT INTO _s VALUES ('o', v_id);
END $$;

-- ── Shape ──────────────────────────────────────────────────────────────────
INSERT INTO _r SELECT 1, 'una sola firma por funcion (args) y solo service_role ejecuta',
  'add_repuesto_inventario:1:10:f agregar_repuesto_manual_divisa_orden:1:11:f agregar_servicio_orden:1:11:f asegurar_tipo_cambio_orden:1:3:f recotizar_orden:1:9:f',
  string_agg(proname || ':' || c || ':' || a || ':' || x, ' ' ORDER BY proname)
  FROM (SELECT p.proname, count(*)::TEXT AS c, max(p.pronargs)::TEXT AS a,
               CASE WHEN bool_or(has_function_privilege('authenticated', p.oid, 'EXECUTE')) THEN 't' ELSE 'f' END AS x
          FROM pg_proc p
         WHERE p.pronamespace = 'public'::regnamespace
           AND p.proname IN ('add_repuesto_inventario', 'agregar_repuesto_manual_divisa_orden', 'agregar_servicio_orden',
                             'asegurar_tipo_cambio_orden', 'recotizar_orden')
         GROUP BY p.proname) f;

-- ── Repuesto local: como siempre, sin foto ─────────────────────────────────
INSERT INTO _s SELECT 'rL', add_repuesto_inventario(pg_temp.s('o'), pg_temp.s('L'), 1)->>'success';
INSERT INTO _r SELECT 10, 'repuesto local (llamada vieja de 3 args) entra con los precios del inventario',
  'true|500|1000|NULL',
  pg_temp.s('rL') || '|' ||
  (SELECT pg_temp.n(precio_unitario) || '|' || pg_temp.n(precio_venta_unitario) || '|' || COALESCE(moneda_origen, 'NULL')
     FROM repuestos_orden WHERE orden_id = pg_temp.s('o') AND inventario_id = pg_temp.s('L'));
INSERT INTO _r SELECT 11, 'orden sin cotizacion todavia; presupuesto sigue la linea local', 'NULL|NULL|1000', pg_temp.orden();

-- ── Repuesto en USD ────────────────────────────────────────────────────────
INSERT INTO _r SELECT 20, 'item en USD sin conversion (llamada vieja) se rechaza', 'ITEM_EN_DIVISA',
  add_repuesto_inventario(pg_temp.s('o'), pg_temp.s('U'), 1)->>'code';
INSERT INTO _r SELECT 21, 'item en USD con moneda que no coincide se rechaza', 'ITEM_EN_DIVISA',
  add_repuesto_inventario(pg_temp.s('o'), pg_temp.s('U'), 1, NULL, 'EUR', 10, 1700, 'BLUE', 17000, 10200)->>'code';
INSERT INTO _r SELECT 22, 'sin stock reservado por los rechazos', '0',
  (SELECT stock_reservado::TEXT FROM inventario WHERE id = pg_temp.s('U'));

INSERT INTO _r SELECT 23, 'primer repuesto USD: entra y fija la cotizacion de la orden', 'true',
  add_repuesto_inventario(pg_temp.s('o'), pg_temp.s('U'), 2, NULL, 'USD', 10, 1700, 'BLUE', 17000, 10200)->>'success';
INSERT INTO _r SELECT 24, 'orden: TC 1700 BLUE; presupuesto 1000 + 2 x 17000', '1700|BLUE|35000', pg_temp.orden();
INSERT INTO _r SELECT 25, 'linea USD: costo y venta locales + foto de origen', '10200|17000|USD|10|1700',
  (SELECT pg_temp.n(precio_unitario) || '|' || pg_temp.n(precio_venta_unitario) || '|' || moneda_origen || '|' ||
          pg_temp.n(precio_origen) || '|' || pg_temp.n(tipo_cambio)
     FROM repuestos_orden WHERE orden_id = pg_temp.s('o') AND inventario_id = pg_temp.s('U'));
INSERT INTO _r SELECT 26, 'segunda linea USD con otra cotizacion: COTIZACION_ORDEN con la vigente', 'COTIZACION_ORDEN|1700',
  (SELECT (r->>'code') || '|' || pg_temp.n((r->>'tipo_cambio')::numeric)
     FROM (SELECT add_repuesto_inventario(pg_temp.s('o'), pg_temp.s('U'), 1, NULL, 'USD', 10, 1800, 'BLUE', 18000, 10800) r) x);
INSERT INTO _r SELECT 27, 'stock reservado: solo las 2 unidades del alta buena', '2',
  (SELECT stock_reservado::TEXT FROM inventario WHERE id = pg_temp.s('U'));

-- ── Servicio y repuesto manual en USD ──────────────────────────────────────
INSERT INTO _r SELECT 30, 'servicio USD con la cotizacion de la orden entra con su foto', 'true|USD|20|1700|34000',
  (SELECT (r->>'success') || '|' || (r->>'moneda_origen') || '|' || pg_temp.n((r->>'precio_origen')::numeric) || '|' ||
          pg_temp.n((r->>'tipo_cambio')::numeric) || '|' || pg_temp.n((r->>'precio_unitario')::numeric)
     FROM (SELECT agregar_servicio_orden(pg_temp.s('o'), 'org-probe-443', NULL, 'Mano de obra USD', 1, 34000, FALSE,
                                         'USD', 20, 1700, 'BLUE') r) x);
INSERT INTO _r SELECT 31, 'servicio USD con otra cotizacion: COTIZACION_ORDEN', 'COTIZACION_ORDEN',
  agregar_servicio_orden(pg_temp.s('o'), 'org-probe-443', NULL, 'X', 1, 36000, FALSE, 'USD', 20, 1800, 'BLUE')->>'code';
INSERT INTO _r SELECT 32, 'servicio local (llamada vieja de 7 args) sin foto', 'true|NULL',
  (SELECT (r->>'success') || '|' || COALESCE(r->>'moneda_origen', 'NULL')
     FROM (SELECT agregar_servicio_orden(pg_temp.s('o'), 'org-probe-443', NULL, 'Limpieza', 1, 2000, FALSE) r) x);
INSERT INTO _r SELECT 33, 'repuesto manual USD entra', 'true',
  agregar_repuesto_manual_divisa_orden(pg_temp.s('o'), 'org-probe-443', 'Manual USD', 1, 5100, 8500, FALSE,
                                       'USD', 5, 1700, 'BLUE')->>'success';
INSERT INTO _r SELECT 34, 'presupuesto: 1000 + 34000 + 34000 + 2000 + 8500', '1700|BLUE|79500', pg_temp.orden();
INSERT INTO _r SELECT 35, 'manual USD de otra org: no encontrada', 'Orden no encontrada',
  agregar_repuesto_manual_divisa_orden(pg_temp.s('o'), 'otra-org', 'X', 1, 1, 1, FALSE, 'USD', 1, 1700, 'BLUE')->>'error';

-- ── Cambiar cotizacion ─────────────────────────────────────────────────────
CREATE FUNCTION pg_temp.lineas(p_tc NUMERIC) RETURNS JSONB LANGUAGE sql AS $$
  SELECT COALESCE(jsonb_agg(l), '[]'::jsonb) FROM (
    SELECT jsonb_build_object('tabla', 'repuesto', 'id', id, 'precio_local', precio_origen * p_tc) l
      FROM repuestos_orden WHERE orden_id = pg_temp.s('o') AND moneda_origen IS NOT NULL
    UNION ALL
    SELECT jsonb_build_object('tabla', 'servicio', 'id', id, 'precio_local', precio_origen * p_tc)
      FROM servicios_orden WHERE orden_id = pg_temp.s('o') AND moneda_origen IS NOT NULL) x
$$;

INSERT INTO _r SELECT 40, 'manual sin motivo: MOTIVO', 'MOTIVO',
  recotizar_orden(pg_temp.s('o'), 'org-probe-443', 1700, 1800, 'MANUAL', 'MANUAL', '  ', 'usr-probe-443', pg_temp.lineas(1800))->>'code';
INSERT INTO _r SELECT 41, 'TC anterior equivocado: COTIZACION_ORDEN', 'COTIZACION_ORDEN',
  recotizar_orden(pg_temp.s('o'), 'org-probe-443', 1600, 1800, 'BLUE', 'HOY', NULL, 'usr-probe-443', pg_temp.lineas(1800))->>'code';
INSERT INTO _r SELECT 42, 'faltan lineas: LINEAS_CAMBIARON', 'LINEAS_CAMBIARON',
  recotizar_orden(pg_temp.s('o'), 'org-probe-443', 1700, 1800, 'BLUE', 'HOY', NULL, 'usr-probe-443',
                  (SELECT jsonb_agg(e) FROM jsonb_array_elements(pg_temp.lineas(1800)) e WHERE e->>'tabla' = 'repuesto'))->>'code';
INSERT INTO _r SELECT 43, 'los rechazos no tocaron nada', '1700|BLUE|79500', pg_temp.orden();

INSERT INTO _r SELECT 44, 'cambio a 1800: total 79500 -> 1000 + 2x18000 + 36000 + 2000 + 9000', 'true|79500|84000|3',
  (SELECT (r->>'success') || '|' || pg_temp.n((r->>'totalAnterior')::numeric) || '|' ||
          pg_temp.n((r->>'totalNuevo')::numeric) || '|' || (r->>'lineas')
     FROM (SELECT recotizar_orden(pg_temp.s('o'), 'org-probe-443', 1700, 1800, 'BLUE', 'HOY', NULL, 'usr-probe-443',
                                  pg_temp.lineas(1800)) r) x);
INSERT INTO _r SELECT 45, 'orden con TC 1800 y presupuesto recalculado', '1800|BLUE|84000', pg_temp.orden();
INSERT INTO _r SELECT 46, 'lineas en divisa con el TC nuevo; el costo del repuesto no se toca', '1800|1800|1800|10200',
  (SELECT string_agg(pg_temp.n(tipo_cambio), '|') FROM (
     SELECT tipo_cambio FROM repuestos_orden WHERE orden_id = pg_temp.s('o') AND moneda_origen IS NOT NULL
     UNION ALL SELECT tipo_cambio FROM servicios_orden WHERE orden_id = pg_temp.s('o') AND moneda_origen IS NOT NULL) t)
  || '|' || (SELECT pg_temp.n(precio_unitario) FROM repuestos_orden WHERE orden_id = pg_temp.s('o') AND inventario_id = pg_temp.s('U'));
INSERT INTO _r SELECT 47, 'la linea local no cambio', '1000',
  (SELECT pg_temp.n(precio_venta_unitario) FROM repuestos_orden WHERE orden_id = pg_temp.s('o') AND inventario_id = pg_temp.s('L'));
INSERT INTO _r SELECT 48, 'recotizaciones y evento interno', '1|HOY|1700|1800|3|COTIZACION_CAMBIADA',
  (SELECT count(*)::TEXT || '|' || max(modo) || '|' || pg_temp.n(max(tipo_cambio_anterior)) || '|' ||
          pg_temp.n(max(tipo_cambio_nuevo)) || '|' || max(lineas_afectadas)::TEXT
     FROM recotizaciones WHERE documento_id = pg_temp.s('o'))
  || '|' || (SELECT max(tipo) FROM orden_eventos WHERE orden_id = pg_temp.s('o') AND tipo = 'COTIZACION_CAMBIADA');

INSERT INTO _s SELECT 'r49', recotizar_orden(pg_temp.s('o'), 'org-probe-443', 1800, 1750, 'MANUAL', 'MANUAL',
  'Precio pactado', 'usr-probe-443', pg_temp.lineas(1750))->>'success';
INSERT INTO _r SELECT 49, 'manual con motivo', 'true|MANUAL|Precio pactado',
  pg_temp.s('r49') || '|' ||
  (SELECT modo || '|' || motivo FROM recotizaciones WHERE documento_id = pg_temp.s('o') AND modo = 'MANUAL');

-- Sin lineas en divisa, la cotizacion vieja no ata: una linea nueva fija la suya.
DO $$
DECLARE v_id TEXT;
BEGIN
  INSERT INTO ordenes_servicio (numero_orden, cliente_id, organization_id, sucursal_id, dispositivo, problema_reportado, estado, tipo_cambio, tipo_cambio_fuente)
  SELECT 944302, cliente_id, organization_id, sucursal_id, 'Equipo 443 b', 'Probe', 'RECIBIDO', 1500, 'BLUE'
    FROM ordenes_servicio WHERE id = pg_temp.s('o') RETURNING id INTO v_id;
  INSERT INTO _s VALUES ('o2', v_id);
END $$;
INSERT INTO _s SELECT 'r55', agregar_servicio_orden(pg_temp.s('o2'), 'org-probe-443', NULL, 'S', 1, 19000, FALSE,
  'USD', 10, 1900, 'BLUE')->>'success';
INSERT INTO _r SELECT 55, 'orden con TC viejo y sin lineas en divisa: la linea nueva fija 1900', 'true|1900',
  pg_temp.s('r55') || '|' || (SELECT pg_temp.n(tipo_cambio) FROM ordenes_servicio WHERE id = pg_temp.s('o2'));

UPDATE ordenes_servicio SET estado = 'ENTREGADO' WHERE id = pg_temp.s('o');
INSERT INTO _r SELECT 50, 'orden entregada: ESTADO', 'ESTADO',
  recotizar_orden(pg_temp.s('o'), 'org-probe-443', 1750, 1800, 'BLUE', 'HOY', NULL, 'usr-probe-443', pg_temp.lineas(1800))->>'code';

SELECT orden, probe, esperado, obtenido, CASE WHEN esperado = obtenido THEN 'OK' ELSE 'FALLA' END AS r
FROM _r ORDER BY orden, probe;

ROLLBACK;
