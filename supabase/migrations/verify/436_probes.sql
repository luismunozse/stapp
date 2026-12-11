-- Verificación de la 436: tope de unidades por pedido y devolución del cupón.
--
-- Correr DESPUÉS de aplicar la 436:  node scripts/db-run.mjs <este archivo>
-- (sin --apply: abre su propia transacción y siempre termina en ROLLBACK).
-- Las pruebas 4 y 5 crean un cupón y rechazan una cotización existente DENTRO
-- de la transacción; el ROLLBACK final deshace todo.

BEGIN;

CREATE TEMP TABLE _r (orden INT, probe TEXT, esperado TEXT, obtenido TEXT);

INSERT INTO _r SELECT 1, 'catálogos con tope 20 por defecto', '0',
  (SELECT count(*) FROM catalogo_config WHERE max_unidades_por_producto IS DISTINCT FROM 20)::text;

INSERT INTO _r SELECT 2, 'existe cotizaciones.cupon_devuelto_at', 'true',
  EXISTS (SELECT 1 FROM information_schema.columns
           WHERE table_name = 'cotizaciones' AND column_name = 'cupon_devuelto_at')::text;

INSERT INTO _r SELECT 3, 'trigger de devolución creado', 'true',
  EXISTS (SELECT 1 FROM pg_trigger
           WHERE tgname = 'cotizaciones_devolver_cupon_catalogo' AND NOT tgisinternal)::text;

-- Prueba funcional: una cotización no borrada ni rechazada recibe un cupón con
-- 1 uso; rechazarla lo deja en 0 y borrarla después no lo baja de nuevo.
CREATE TEMP TABLE _cot AS
  SELECT id, organization_id FROM cotizaciones
   WHERE deleted_at IS NULL AND estado::text <> 'RECHAZADA'
   ORDER BY created_at DESC LIMIT 1;

INSERT INTO catalogo_cupones (id, organization_id, codigo, tipo, valor, usos_actuales)
SELECT 'probe-436', organization_id, 'PROBE436', 'monto', 1, 1 FROM _cot;

UPDATE cotizaciones SET cupon_id = 'probe-436' WHERE id = (SELECT id FROM _cot);
UPDATE cotizaciones SET estado = 'RECHAZADA' WHERE id = (SELECT id FROM _cot);

INSERT INTO _r SELECT 4, 'rechazar devuelve el uso', '0',
  (SELECT usos_actuales FROM catalogo_cupones WHERE id = 'probe-436')::text;

UPDATE catalogo_cupones SET usos_actuales = 1 WHERE id = 'probe-436';
UPDATE cotizaciones SET deleted_at = NOW() WHERE id = (SELECT id FROM _cot);

INSERT INTO _r SELECT 5, 'borrar después de rechazar no lo devuelve dos veces', '1',
  (SELECT usos_actuales FROM catalogo_cupones WHERE id = 'probe-436')::text;

SELECT orden, probe, esperado, obtenido,
       CASE WHEN esperado = obtenido THEN 'OK' ELSE 'FALLO' END AS resultado
  FROM _r ORDER BY orden;

ROLLBACK;
