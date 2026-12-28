-- Verificación de garantias_costo_recupero (446).
--
-- Correr DESPUÉS de aplicar:  node scripts/db-run.mjs supabase/migrations/verify/446_probes.sql
-- (sin --apply: termina en ROLLBACK). Trabaja sobre una organización de prueba
-- que crea y deshace: no lee ni toca datos de ningún taller.
-- Resultado: UN select, todo en ok = true.

BEGIN;

CREATE TEMP TABLE _r (orden INT, probe TEXT, esperado TEXT, obtenido TEXT);

CREATE FUNCTION pg_temp.codigo(p_sql TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN 'OK';
EXCEPTION
  WHEN check_violation THEN RETURN 'CHECK';
  WHEN unique_violation THEN RETURN 'UNIQUE';
  WHEN OTHERS THEN RETURN split_part(SQLERRM, ':', 1);
END $$;

INSERT INTO organizations (id, nombre, slug) VALUES
  ('p446-org', 'Prueba 446', 'prueba-446-probe'), ('p446-otra', 'Otra 446', 'otra-446-probe');
INSERT INTO sucursales (id, organization_id, nombre, principal) VALUES ('p446-norte', 'p446-org', 'Norte', FALSE);
INSERT INTO users (id, email, nombre, rol, organization_id) VALUES ('p446-user', 'probe446@example.com', 'Prueba', 'ADMIN', 'p446-org');
INSERT INTO clientes (id, nombre, telefono, organization_id) VALUES ('p446-cli', 'Cliente de prueba', '1100000000', 'p446-org');
INSERT INTO proveedores (id, nombre, organization_id) VALUES ('p446-prov', 'Proveedor', 'p446-org'), ('p446-ajeno', 'Ajeno', 'p446-otra');
INSERT INTO inventario (id, codigo, nombre, categoria, precio_compra, precio_venta, stock, organization_id) VALUES
  ('p446-inv', 'P446', 'Pantalla', 'OTROS', 40, 90, 10, 'p446-org');

-- Una orden original con servicio de 100 y cuatro re-ingresos distintos.
CREATE FUNCTION pg_temp.orden(p_id TEXT, p_numero INT, p_horas NUMERIC DEFAULT 0, p_hora NUMERIC DEFAULT 0,
                              p_cobrado NUMERIC DEFAULT 0, p_estado TEXT DEFAULT 'RECIBIDO') RETURNS VOID LANGUAGE sql AS $$
  INSERT INTO ordenes_servicio (id, numero_orden, cliente_id, dispositivo, tipo_dispositivo, problema_reportado, organization_id,
                                sucursal_id, tecnico_id, estado, horas_trabajadas, costo_hora_snapshot, total_cobrado)
  VALUES (p_id, p_numero, 'p446-cli', 'Equipo de prueba', 'CELULAR', 'x', 'p446-org',
          (SELECT id FROM sucursales WHERE organization_id = 'p446-org' AND principal), 'p446-user', p_estado::estado_orden, p_horas, p_hora, p_cobrado);
$$;
SELECT pg_temp.orden('p446-o0', 99001);
INSERT INTO servicios_orden (orden_id, nombre, cantidad, precio_unitario) VALUES ('p446-o0', 'Cambio de pantalla', 1, 100);
SELECT pg_temp.orden('p446-r1', 99002);                                  -- estimada: 100 + repuesto 2 x 40
SELECT pg_temp.orden('p446-r2', 99003, 2, 25);                           -- horas: 50
SELECT pg_temp.orden('p446-r3', 99004, 0, 0, 500);                 -- cobró más que el costo
SELECT pg_temp.orden('p446-r4', 99005, 0, 0, 0, 'CANCELADO');      -- no se rehízo
INSERT INTO repuestos_orden (orden_id, inventario_id, cantidad, precio_unitario, nombre) VALUES ('p446-r1', 'p446-inv', 2, 40, 'Pantalla');
INSERT INTO garantias (id, orden_id, dias_validez, fecha_inicio, fecha_vencimiento, organization_id)
  VALUES ('p446-g', 'p446-o0', 90, NOW(), NOW() + interval '90 days', 'p446-org') ON CONFLICT DO NOTHING;

-- Cada reclamo se inserta cerrado: el índice único admite un solo abierto por garantía.
INSERT INTO reclamos_garantia (id, garantia_id, descripcion, causa, estado, tipo_resolucion, orden_reingreso_id, fecha_decision)
SELECT 'p446-c' || n, (SELECT id FROM garantias WHERE orden_id = 'p446-o0'), 'x', 'MISMA_FALLA', 'RESUELTO', 'REINGRESO', o, NOW()
  FROM (VALUES (1, 'p446-r1'), (2, 'p446-r2'), (3, 'p446-r3'), (4, 'p446-r4'), (5, NULL)) AS t(n, o);
INSERT INTO reclamos_garantia (id, garantia_id, descripcion, estado, motivo_rechazo)
SELECT 'p446-rech', id, 'x', 'RECHAZADO', 'x' FROM garantias WHERE orden_id = 'p446-o0';

-- ── Reclamo al proveedor ────────────────────────────────────────────────────
INSERT INTO _r SELECT 1, 'la organización sale del reclamo', 'p446-org', NULL;
INSERT INTO reclamos_proveedor (id, reclamo_id, organization_id, proveedor_id, proveedor_nombre, inventario_id, descripcion, monto_reclamado, clave_idempotencia)
  VALUES ('p446-p1', 'p446-c1', 'p446-otra', 'p446-prov', 'Proveedor', 'p446-inv', 'Pantalla', 40, 'k1');
UPDATE _r SET obtenido = (SELECT organization_id FROM reclamos_proveedor WHERE id = 'p446-p1') WHERE orden = 1;
INSERT INTO _r SELECT 2, 'doble clic: misma clave', 'UNIQUE', pg_temp.codigo($q$INSERT INTO reclamos_proveedor (reclamo_id, proveedor_id, proveedor_nombre, descripcion, clave_idempotencia) VALUES ('p446-c1', 'p446-prov', 'Proveedor', 'Pantalla', 'k1')$q$);
INSERT INTO _r SELECT 3, 'reclamo rechazado no se le reclama a nadie', 'RECLAMO_NO_ACEPTADO', pg_temp.codigo($q$INSERT INTO reclamos_proveedor (reclamo_id, proveedor_id, proveedor_nombre, descripcion) VALUES ('p446-rech', 'p446-prov', 'P', 'x')$q$);
INSERT INTO _r SELECT 4, 'proveedor de otra organización', 'PROVEEDOR_INVALIDO', pg_temp.codigo($q$INSERT INTO reclamos_proveedor (reclamo_id, proveedor_id, proveedor_nombre, descripcion) VALUES ('p446-c1', 'p446-ajeno', 'P', 'x')$q$);
INSERT INTO _r SELECT 5, 'pasar a un proveedor de otra organización', 'PROVEEDOR_INVALIDO', pg_temp.codigo($q$UPDATE reclamos_proveedor SET proveedor_id = 'p446-ajeno' WHERE id = 'p446-p1'$q$);
INSERT INTO _r SELECT 6, 'sin respuesta no hay plata recuperada', 'CHECK', pg_temp.codigo($q$UPDATE reclamos_proveedor SET estado = 'ENVIADO', monto_recuperado = 10 WHERE id = 'p446-p1'$q$);
INSERT INTO _r SELECT 7, 'rechazado con monto', 'CHECK', pg_temp.codigo($q$UPDATE reclamos_proveedor SET estado = 'RECHAZADO', monto_recuperado = 10 WHERE id = 'p446-p1'$q$);
INSERT INTO _r SELECT 8, 'monto negativo', 'CHECK', pg_temp.codigo($q$UPDATE reclamos_proveedor SET estado = 'ACREDITADO', monto_recuperado = -1 WHERE id = 'p446-p1'$q$);

-- ── Costos ──────────────────────────────────────────────────────────────────
CREATE FUNCTION pg_temp.costos(p_org TEXT DEFAULT 'p446-org', p_suc TEXT DEFAULT NULL) RETURNS JSONB LANGUAGE sql AS $$
  SELECT costos_garantias(p_org, NOW() - interval '1 day', NOW() + interval '1 day', p_suc);
$$;
CREATE FUNCTION pg_temp.fila(p_id TEXT) RETURNS TEXT LANGUAGE sql AS $$
  SELECT concat_ws('/', (x->>'repuestos')::numeric::int, (x->>'manoObra')::numeric::int, x->>'manoObraEstimada', (x->>'cobrado')::numeric::int, (x->>'costo')::numeric::int, x->>'sinDatos')
    FROM jsonb_array_elements(pg_temp.costos()->'reclamos') x WHERE x->>'id' = p_id;
$$;
INSERT INTO _r SELECT 10, 'repuestos + mano de obra estimada con la orden original', '80/100/true/0/180/false', pg_temp.fila('p446-c1');
INSERT INTO _r SELECT 11, 'con horas cargadas no estima', '0/50/false/0/50/false', pg_temp.fila('p446-c2');
INSERT INTO _r SELECT 12, 'lo cobrado descuenta y nunca da negativo', '0/100/true/500/0/false', pg_temp.fila('p446-c3');
INSERT INTO _r SELECT 13, 're-ingreso cancelado: no se rehízo el trabajo', '0/0/false/0/0/false', pg_temp.fila('p446-c4');
INSERT INTO _r SELECT 14, 'sin orden de re-ingreso: costo desconocido', '0/0/false/0/0/true', pg_temp.fila('p446-c5');
INSERT INTO _r SELECT 15, 'el rechazado no cuesta ni figura', '5', jsonb_array_length(pg_temp.costos()->'reclamos')::text;
INSERT INTO _r SELECT 16, 'otra organización no ve nada', '0/0', jsonb_array_length(pg_temp.costos('p446-otra')->'reclamos') || '/' || jsonb_array_length(pg_temp.costos('p446-otra')->'pendientes');
INSERT INTO _r SELECT 17, 'otra sucursal no ve nada', '0/0', jsonb_array_length(pg_temp.costos('p446-org', 'p446-norte')->'reclamos') || '/' || jsonb_array_length(pg_temp.costos('p446-org', 'p446-norte')->'pendientes');
INSERT INTO _r SELECT 18, 'fuera del período no hay reclamos, pero sí el RMA sin respuesta', '0/1',
  jsonb_array_length(c->'reclamos') || '/' || jsonb_array_length(c->'pendientes')
  FROM costos_garantias('p446-org', NOW() - interval '9 days', NOW() - interval '8 days') c;
UPDATE reclamos_proveedor SET estado = 'ACREDITADO', monto_recuperado = 30, fecha_respuesta = CURRENT_DATE WHERE id = 'p446-p1';
INSERT INTO _r SELECT 19, 'respondido: sale de pendientes y suma lo recuperado', '0/30.00',
  jsonb_array_length(pg_temp.costos()->'pendientes') || '/' ||
  (SELECT x->'proveedores'->0->>'recuperado' FROM jsonb_array_elements(pg_temp.costos()->'reclamos') x WHERE x->>'id' = 'p446-c1');
DELETE FROM proveedores WHERE id = 'p446-prov';
INSERT INTO _r SELECT 20, 'borrar el proveedor conserva el historial', 'Proveedor/30.00/sin id',
  concat_ws('/', proveedor_nombre, monto_recuperado, COALESCE(proveedor_id, 'sin id')) FROM reclamos_proveedor WHERE id = 'p446-p1';
INSERT INTO _r SELECT 21, 'el RMA no mueve stock', '10', (SELECT stock FROM inventario WHERE id = 'p446-inv')::text;

-- ── Venta: cambio y reintegro ───────────────────────────────────────────────
CREATE TEMP TABLE _v AS SELECT crear_venta_atomica(
    p_org_id => 'p446-org', p_vendedor_id => 'p446-user', p_cliente_id => 'p446-cli', p_cliente_nombre => 'Cliente de prueba',
    p_cliente_telefono => '1100000000', p_subtotal => 180, p_descuento => 0, p_tipo_descuento => 'MONTO',
    p_porcentaje_descuento => 0, p_total => 180, p_metodo_pago => 'EFECTIVO', p_observaciones => NULL,
    p_numero_referencia => NULL, p_cuotas => NULL, p_recargo_porcentaje => NULL, p_monto_original => NULL,
    p_items => '[{"inventarioId":"p446-inv","descripcion":"Pantalla","cantidad":2,"precioUnitario":90,"diasGarantia":90}]'::jsonb,
    p_pagos => '[{"metodo":"EFECTIVO","monto":180}]'::jsonb, p_idempotency_key => NULL, p_deposito_id => NULL,
    p_sucursal_id => (SELECT id FROM sucursales WHERE organization_id = 'p446-org' AND principal)) AS v;
INSERT INTO reclamos_garantia (id, garantia_venta_id, descripcion) SELECT 'p446-v1', id, 'x' FROM garantias_venta WHERE venta_id = (SELECT v->>'ventaId' FROM _v);
SELECT resolver_reclamo_venta_cambio('p446-org', 'p446-v1', 'p446-user');
INSERT INTO _r SELECT 30, 'el cambio cuesta lo que costó la unidad entregada', '0/0/false/0/40/false', pg_temp.fila('p446-v1');
INSERT INTO reclamos_garantia (id, garantia_venta_id, descripcion) SELECT 'p446-v2', id, 'x' FROM garantias_venta WHERE venta_id = (SELECT v->>'ventaId' FROM _v);
SELECT resolver_reclamo_venta_reintegro('p446-org', 'p446-v2', 'p446-user', NULL, 'TRANSFERENCIA');
INSERT INTO _r SELECT 31, 'el reintegro cuesta lo que se devolvió', '0/0/false/0/90/false', pg_temp.fila('p446-v2');

-- ── Permisos ────────────────────────────────────────────────────────────────
INSERT INTO _r SELECT 40, 'sin permisos para anon ni authenticated', '0/0/true',
  (SELECT count(*) FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name = 'reclamos_proveedor' AND grantee IN ('anon', 'authenticated', 'PUBLIC'))
  || '/' || (SELECT count(*) FROM (VALUES ('anon'), ('authenticated')) AS rol(nombre)
              WHERE has_function_privilege(rol.nombre, 'public.costos_garantias(text, timestamptz, timestamptz, text)', 'EXECUTE'))
  || '/' || (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.reclamos_proveedor'::regclass)::text;

SELECT orden, probe, esperado, obtenido, (esperado IS NOT DISTINCT FROM obtenido) AS ok FROM _r ORDER BY orden;

ROLLBACK;
