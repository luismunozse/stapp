-- Verificación de 466 (historial de correos manuales).
-- node scripts/db-run.mjs supabase/migrations/verify/466_probes.sql   (termina en ROLLBACK)
-- Resultado: UN select, todo en ok = true.

BEGIN;

CREATE TEMP TABLE _r (orden INT, probe TEXT, esperado TEXT, obtenido TEXT);
GRANT ALL ON _r TO service_role;

INSERT INTO organizations (id, nombre, slug) VALUES ('p466-org', 'Prueba 466', 'prueba-466-probe');
INSERT INTO users (id, email, nombre, rol, organization_id) VALUES ('p466-user', 'probe466@example.com', 'Prueba', 'ADMIN', 'p466-org');

-- Lo mismo que hace la ruta, con el mismo rol.
SET LOCAL ROLE service_role;
INSERT INTO admin_emails (organization_id, sent_by, destinatario_email, asunto, contenido, estado)
  VALUES ('p466-org', 'p466-user', 'a@example.com', 'Hola', 'Texto', 'ENVIADO');
INSERT INTO admin_emails (organization_id, sent_by, destinatario_email, asunto, contenido, estado, error_message)
  VALUES ('p466-org', 'p466-user', 'b@example.com', 'Hola', 'Texto', 'ERROR', 'falló');
INSERT INTO _r SELECT 1, 'service_role guarda y lee', '2', count(*)::text FROM admin_emails WHERE organization_id = 'p466-org';
RESET ROLE;

INSERT INTO _r SELECT 2, 'RLS activa', 'true', relrowsecurity::text FROM pg_class WHERE oid = 'public.admin_emails'::regclass;
INSERT INTO _r SELECT 3, 'anon sin acceso', 'false', has_table_privilege('anon', 'public.admin_emails', 'SELECT, INSERT, UPDATE, DELETE')::text;
INSERT INTO _r SELECT 4, 'authenticated sin acceso', 'false', has_table_privilege('authenticated', 'public.admin_emails', 'SELECT, INSERT, UPDATE, DELETE')::text;

DO $$
BEGIN
  INSERT INTO admin_emails (organization_id, destinatario_email, asunto, contenido, estado)
    VALUES ('p466-org', 'c@example.com', 'Hola', 'Texto', 'OTRO');
  INSERT INTO _r VALUES (5, 'estado desconocido rechazado', 'rechazado', 'aceptado');
EXCEPTION WHEN check_violation THEN
  INSERT INTO _r VALUES (5, 'estado desconocido rechazado', 'rechazado', 'rechazado');
END $$;

DELETE FROM users WHERE id = 'p466-user';
INSERT INTO _r SELECT 6, 'borrar el usuario conserva el historial', '2/0', count(*) || '/' || count(sent_by) FROM admin_emails WHERE organization_id = 'p466-org';

DELETE FROM organizations WHERE id = 'p466-org';
INSERT INTO _r SELECT 7, 'borrar el taller borra su historial', '0', count(*)::text FROM admin_emails WHERE organization_id = 'p466-org';

SELECT orden, probe, esperado, obtenido, esperado = obtenido AS ok FROM _r ORDER BY orden;

ROLLBACK;
