-- Verificación de 459 (cancelar el re-ingreso reabre el reclamo).
-- node scripts/db-run.mjs supabase/migrations/verify/459_probes.sql   (termina en ROLLBACK)
-- Trabaja sobre una organización de prueba que crea y deshace.
-- Resultado: UN select, todo en ok = true.

BEGIN;

CREATE TEMP TABLE _r (orden INT, probe TEXT, esperado TEXT, obtenido TEXT);

INSERT INTO organizations (id, nombre, slug) VALUES ('p459-org', 'Prueba 459', 'prueba-459-probe');
INSERT INTO sucursales (id, organization_id, nombre, principal) VALUES ('p459-suc', 'p459-org', 'Centro', TRUE) ON CONFLICT DO NOTHING;
INSERT INTO users (id, email, nombre, rol, organization_id) VALUES ('p459-user', 'probe459@example.com', 'Prueba', 'ADMIN', 'p459-org');
INSERT INTO clientes (id, nombre, telefono, organization_id) VALUES ('p459-cli', 'Cliente de prueba', '1100000000', 'p459-org');
INSERT INTO ordenes_servicio (id, numero_orden, codigo_orden, cliente_id, dispositivo, tipo_dispositivo, problema_reportado, estado, organization_id, sucursal_id)
  VALUES ('p459-o1', 1, 'P459-1', 'p459-cli', 'Celular', 'CELULAR', 'No enciende', 'ENTREGADO', 'p459-org', (SELECT id FROM sucursales WHERE organization_id = 'p459-org' AND principal));
INSERT INTO garantias (id, orden_id, dias_validez, fecha_inicio, fecha_vencimiento, estado, organization_id)
  VALUES ('p459-g', 'p459-o1', 90, NOW(), NOW() + interval '90 days', 'ACTIVA', 'p459-org')
  ON CONFLICT (orden_id) DO UPDATE SET id = 'p459-g';
INSERT INTO ordenes_servicio (id, numero_orden, codigo_orden, cliente_id, dispositivo, tipo_dispositivo, problema_reportado, estado, organization_id, sucursal_id, es_reingreso, orden_origen_id, garantia_origen_id)
  VALUES ('p459-o2', 2, 'P459-2', 'p459-cli', 'Celular', 'CELULAR', 'No enciende', 'RECIBIDO', 'p459-org', (SELECT id FROM sucursales WHERE organization_id = 'p459-org' AND principal), TRUE, 'p459-o1', 'p459-g');
INSERT INTO reclamos_garantia (id, garantia_id, descripcion, causa, estado, orden_reingreso_id, decidido_por, fecha_decision)
  VALUES ('p459-r1', 'p459-g', 'No enciende', 'MISMA_FALLA', 'ACEPTADO', 'p459-o2', 'p459-user', NOW());

CREATE FUNCTION pg_temp.foto() RETURNS TEXT LANGUAGE sql AS $$
  SELECT concat_ws('/', r.estado::text, COALESCE(r.orden_reingreso_id, '-'), COALESCE(r.decidido_por, '-'), g.estado::text)
    FROM reclamos_garantia r JOIN garantias g ON g.id = r.garantia_id WHERE r.id = 'p459-r1';
$$;

INSERT INTO _r SELECT 1, 'punto de partida', 'ACEPTADO/p459-o2/p459-user/RECLAMADA', pg_temp.foto();
UPDATE ordenes_servicio SET estado = 'EN_REPARACION' WHERE id = 'p459-o2';
INSERT INTO _r SELECT 2, 'otro cambio de estado no lo toca', 'ACEPTADO/p459-o2/p459-user/RECLAMADA', pg_temp.foto();
UPDATE ordenes_servicio SET estado = 'CANCELADO' WHERE id = 'p459-o2';
INSERT INTO _r SELECT 3, 'cancelar lo vuelve a dejar por decidir', 'PENDIENTE/-/-/RECLAMADA', pg_temp.foto();
UPDATE ordenes_servicio SET estado = 'EN_REPARACION' WHERE id = 'p459-o2';
INSERT INTO _r SELECT 4, 'reactivar la orden lo vuelve a vincular', 'ACEPTADO/p459-o2/-/RECLAMADA', pg_temp.foto();
UPDATE ordenes_servicio SET estado = 'CANCELADO' WHERE id = 'p459-o2';
UPDATE reclamos_garantia SET estado = 'RECHAZADO', motivo_rechazo = 'Prueba' WHERE id = 'p459-r1';
UPDATE ordenes_servicio SET estado = 'EN_REPARACION' WHERE id = 'p459-o2';
INSERT INTO _r SELECT 5, 'un reclamo ya rechazado no se toca', 'RECHAZADO/-/-/ACTIVA', pg_temp.foto();
INSERT INTO _r SELECT 6, 'no quedan reclamos trabados en ninguna organización', '0',
  (SELECT count(*)::text FROM reclamos_garantia r JOIN ordenes_servicio o ON o.id = r.orden_reingreso_id WHERE o.estado::text = 'CANCELADO' AND r.estado = 'ACEPTADO');

SELECT orden, probe, esperado, obtenido, (esperado IS NOT DISTINCT FROM obtenido) AS ok FROM _r ORDER BY orden;

ROLLBACK;
