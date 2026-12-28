-- Verificación de 468 (clientes con el mismo teléfono).
-- node scripts/db-run.mjs supabase/migrations/verify/468_probes.sql   (termina en ROLLBACK)
-- Resultado: UN select, todo en ok = true.

BEGIN;

CREATE TEMP TABLE _r (orden INT, probe TEXT, esperado TEXT, obtenido TEXT);

INSERT INTO organizations (id, nombre, slug) VALUES
  ('p468-org', 'Prueba 468', 'prueba-468-probe'),
  ('p468-otra', 'Prueba 468 otra', 'prueba-468-probe-otra');

INSERT INTO clientes (organization_id, nombre, telefono) VALUES
  ('p468-org', 'Cliente uno', '1100000000'),
  ('p468-org', 'Cliente dos', '1100000000');
INSERT INTO _r SELECT 1, 'dos clientes con el mismo teléfono', '2', count(*)::text
  FROM clientes WHERE organization_id = 'p468-org' AND telefono = '1100000000';

INSERT INTO clientes (organization_id, nombre, telefono) VALUES
  ('p468-org', 'Sin teléfono', ''), ('p468-otra', 'Sin teléfono', '');
DO $$
BEGIN
  INSERT INTO clientes (organization_id, nombre, telefono) VALUES ('p468-org', 'Otro sin teléfono', '');
  INSERT INTO _r VALUES (2, 'segundo cliente sin teléfono rechazado', 'rechazado', 'aceptado');
EXCEPTION WHEN unique_violation THEN
  INSERT INTO _r VALUES (2, 'segundo cliente sin teléfono rechazado', 'rechazado', 'rechazado');
END $$;

INSERT INTO _r SELECT 3, 'la restricción vieja no está', '0', count(*)::text
  FROM pg_constraint WHERE conrelid = 'public.clientes'::regclass AND conname = 'clientes_organization_id_telefono_key';
INSERT INTO _r SELECT 4, 'índices nuevos', '2', count(*)::text
  FROM pg_indexes WHERE schemaname = 'public'
   AND indexname IN ('clientes_sin_telefono_unico_idx', 'clientes_organization_telefono_idx');

SELECT orden, probe, esperado, obtenido, esperado = obtenido AS ok FROM _r ORDER BY orden;

ROLLBACK;
