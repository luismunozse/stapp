-- Verificación de 470 (mantenimientos programados).
-- node scripts/db-run.mjs supabase/migrations/verify/470_probes.sql   (termina en ROLLBACK)
-- Resultado: UN select, todo en ok = true.

BEGIN;

CREATE TEMP TABLE _r (orden INT, probe TEXT, esperado TEXT, obtenido TEXT);
GRANT ALL ON _r TO service_role;

INSERT INTO organizations (id, nombre, slug) VALUES ('p470-org', 'Prueba 470', 'prueba-470-probe');
INSERT INTO sucursales (id, organization_id, nombre) VALUES ('p470-suc', 'p470-org', 'Sucursal 470');
INSERT INTO clientes (id, organization_id, nombre, telefono) VALUES ('p470-cli', 'p470-org', 'Cliente', '1100000470');
INSERT INTO servicios (id, organization_id, codigo, nombre, precio) VALUES ('p470-ser', 'p470-org', 'P470', 'Mantenimiento', 100);

SET LOCAL ROLE service_role;
INSERT INTO mantenimientos (id, organization_id, cliente_id, sucursal_id, servicio_id, tipo_dispositivo, descripcion, dia_del_mes, cada_meses, proxima_fecha)
  VALUES ('p470-man', 'p470-org', 'p470-cli', 'p470-suc', 'p470-ser', 'OTRO', 'PCs', 31, 1, '2027-01-31');
INSERT INTO _r SELECT 1, 'service_role guarda y lee', '1', count(*)::text FROM mantenimientos WHERE organization_id = 'p470-org';
INSERT INTO ordenes_servicio (id, numero_orden, cliente_id, organization_id, sucursal_id, dispositivo, problema_reportado, mantenimiento_id, mantenimiento_fecha)
  VALUES ('p470-o1', 1, 'p470-cli', 'p470-org', 'p470-suc', 'PCs', 'Mantenimiento', 'p470-man', '2027-01-31');
RESET ROLE;

DO $$
BEGIN
  INSERT INTO ordenes_servicio (id, numero_orden, cliente_id, organization_id, sucursal_id, dispositivo, problema_reportado, mantenimiento_id, mantenimiento_fecha)
    VALUES ('p470-o2', 2, 'p470-cli', 'p470-org', 'p470-suc', 'PCs', 'Mantenimiento', 'p470-man', '2027-01-31');
  INSERT INTO _r VALUES (2, 'la misma fecha no genera dos órdenes', 'rechazada', 'aceptada');
EXCEPTION WHEN unique_violation THEN
  INSERT INTO _r VALUES (2, 'la misma fecha no genera dos órdenes', 'rechazada', 'rechazada');
END $$;

INSERT INTO ordenes_servicio (id, numero_orden, cliente_id, organization_id, sucursal_id, dispositivo, problema_reportado)
  VALUES ('p470-o3', 3, 'p470-cli', 'p470-org', 'p470-suc', 'A', 'x'), ('p470-o4', 4, 'p470-cli', 'p470-org', 'p470-suc', 'B', 'x');
INSERT INTO _r SELECT 3, 'las órdenes comunes no chocan entre sí', '2', count(*)::text FROM ordenes_servicio WHERE id IN ('p470-o3', 'p470-o4');

DO $$
BEGIN
  UPDATE mantenimientos SET cada_meses = 4 WHERE id = 'p470-man';
  INSERT INTO _r VALUES (4, 'frecuencia desconocida', 'rechazada', 'aceptada');
EXCEPTION WHEN check_violation THEN
  INSERT INTO _r VALUES (4, 'frecuencia desconocida', 'rechazada', 'rechazada');
END $$;

INSERT INTO _r SELECT 5, 'RLS activa', 'true', relrowsecurity::text FROM pg_class WHERE oid = 'public.mantenimientos'::regclass;
INSERT INTO _r SELECT 6, 'anon sin acceso', 'false', has_table_privilege('anon', 'public.mantenimientos', 'SELECT, INSERT, UPDATE, DELETE')::text;
INSERT INTO _r SELECT 7, 'authenticated sin acceso', 'false', has_table_privilege('authenticated', 'public.mantenimientos', 'SELECT, INSERT, UPDATE, DELETE')::text;

DELETE FROM mantenimientos WHERE id = 'p470-man';
INSERT INTO _r SELECT 8, 'borrar el mantenimiento deja su orden', '1/0', count(*) || '/' || count(mantenimiento_id) FROM ordenes_servicio WHERE id = 'p470-o1';

SELECT orden, probe, esperado, obtenido, esperado = obtenido AS ok FROM _r ORDER BY orden;

ROLLBACK;
