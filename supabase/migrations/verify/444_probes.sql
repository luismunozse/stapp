-- Verificación de garantias_cobertura_causa_evidencia (444).
--
-- Correr DESPUÉS de aplicar:  node scripts/db-run.mjs supabase/migrations/verify/444_probes.sql
-- (sin --apply: termina en ROLLBACK). Las filas de prueba se deshacen.
-- Resultado: UN select, todo en ok = true.

BEGIN;

CREATE TEMP TABLE _r (orden INT, probe TEXT, esperado TEXT, obtenido TEXT);

INSERT INTO _r
SELECT 1, 'columnas nuevas', '5', count(*)::text
FROM information_schema.columns
WHERE table_schema = 'public'
  AND ((table_name = 'garantias' AND column_name IN ('alcance', 'exclusiones'))
    OR (table_name = 'garantias_venta' AND column_name = 'exclusiones')
    OR (table_name = 'organizations' AND column_name = 'garantia_exclusiones_default')
    OR (table_name = 'reclamos_garantia' AND column_name = 'causa'));

INSERT INTO _r
SELECT 2, 'restricciones validadas', '5', count(*)::text
FROM pg_constraint
WHERE convalidated
  AND conname IN ('garantias_alcance_check', 'garantias_exclusiones_check', 'garantias_venta_exclusiones_check',
                  'organizations_garantia_exclusiones_default_check', 'reclamos_garantia_causa_check');

INSERT INTO _r
SELECT 3, 'v_garantias con security_invoker', 'true',
       (COALESCE(reloptions, '{}') @> ARRAY['security_invoker=true'])::text
FROM pg_class WHERE oid = 'public.v_garantias'::regclass;

INSERT INTO _r
SELECT 4, 'v_garantias sin grants a anon ni authenticated', '0', count(*)::text
FROM information_schema.role_table_grants
WHERE table_schema = 'public' AND table_name = 'v_garantias' AND grantee IN ('anon', 'authenticated', 'PUBLIC');

INSERT INTO _r
SELECT 5, 'v_garantias tiene alcance, exclusiones y serie', '3', count(*)::text
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'v_garantias' AND column_name IN ('alcance', 'exclusiones', 'serie');

INSERT INTO _r
SELECT 6, 'v_garantias tiene las mismas filas que las dos tablas', 'true',
       ((SELECT count(*) FROM v_garantias) =
        (SELECT count(*) FROM garantias g JOIN ordenes_servicio o ON o.id = g.orden_id WHERE NOT o.es_practica)
        + (SELECT count(*) FROM garantias_venta gv JOIN ventas v ON v.id = gv.venta_id JOIN items_venta iv ON iv.id = gv.item_venta_id))::text;

INSERT INTO _r
SELECT 7, 'trigger de exclusiones de venta', '1', count(*)::text
FROM pg_trigger WHERE tgname = 'garantias_venta_exclusiones_default' AND NOT tgisinternal;

INSERT INTO _r
SELECT 8, 'fotos de reclamo con RLS', 'true', relrowsecurity::text
FROM pg_class WHERE oid = 'public.reclamos_garantia_fotos'::regclass;

INSERT INTO _r
SELECT 9, 'ningún alcance pendiente de backfill', '0', count(*)::text
FROM garantias g JOIN ordenes_servicio o ON o.id = g.orden_id
WHERE g.alcance IS NULL AND o.garantia_presupuesto_alcance IN ('REPUESTO', 'MANO_OBRA', 'AMBOS');

INSERT INTO _r
SELECT 11, 'la serie de una venta solo lista series de esa venta y ese producto', '0', count(*)::text
FROM v_garantias vg
JOIN garantias_venta gv ON gv.id = vg.id AND vg.origen = 'VENTA'
JOIN items_venta iv ON iv.id = gv.item_venta_id
CROSS JOIN LATERAL unnest(string_to_array(vg.serie, ' ')) AS x(numero)
WHERE NOT EXISTS (
  SELECT 1 FROM inventario_series s
   WHERE s.numero_serie = x.numero AND s.venta_id = gv.venta_id AND s.inventario_id = iv.inventario_id
);

-- 10. Una garantía de venta nueva toma el default de la org (se deshace al final).
SAVEPOINT p10;
DO $$
DECLARE
  v_gv garantias_venta%ROWTYPE;
  v_obtenido TEXT;
BEGIN
  SELECT * INTO v_gv FROM garantias_venta LIMIT 1;
  IF v_gv.id IS NULL THEN
    INSERT INTO _r VALUES (10, 'venta nueva toma las exclusiones de la org', '{HUMEDAD}', 'sin garantías de venta para probar');
    RETURN;
  END IF;
  UPDATE organizations SET garantia_exclusiones_default = ARRAY['HUMEDAD'] WHERE id = v_gv.organization_id;
  v_gv.id := 'probe444-' || gen_random_uuid()::text;
  v_gv.numero_garantia := 'PROBE444';
  v_gv.exclusiones := NULL;
  INSERT INTO garantias_venta SELECT v_gv.*;
  SELECT exclusiones::text INTO v_obtenido FROM garantias_venta WHERE id = v_gv.id;
  INSERT INTO _r VALUES (10, 'venta nueva toma las exclusiones de la org', '{HUMEDAD}', v_obtenido);
END $$;

SELECT orden, probe, esperado, obtenido, (esperado = obtenido) AS ok FROM _r ORDER BY orden;

ROLLBACK;
