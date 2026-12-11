-- Verificación de la 434: el cupón del catálogo queda como descuento global.
--
-- Correr DESPUÉS de aplicar la 434:  node scripts/db-run.mjs <este archivo>
-- (sin --apply: abre su propia transacción y siempre termina en ROLLBACK).
-- No crea datos. Verde = obtenido igual a esperado.
--
-- La segunda consulta lista las cotizaciones del catálogo que ya perdieron el
-- cupón (se editaron o se convirtieron en venta antes de la 434). La 434 no
-- las toca: corregirlas es decisión del taller.

BEGIN;

CREATE TEMP TABLE _r (orden INT, probe TEXT, esperado TEXT, obtenido TEXT);

INSERT INTO _r SELECT 1, 'la función guarda el cupón como descuento fijo', 'true',
  (pg_get_functiondef('public.crear_cotizacion_publica_atomica(jsonb, jsonb, jsonb, text)'::regprocedure)
     LIKE '%THEN ''fijo'' ELSE ''porcentaje''%')::text;

INSERT INTO _r SELECT 2, 'anon no puede ejecutarla', 'false',
  has_function_privilege('anon', 'public.crear_cotizacion_publica_atomica(jsonb, jsonb, jsonb, text)', 'EXECUTE')::text;

INSERT INTO _r SELECT 3, 'no quedan cotizaciones con el cupón descontado y sin descuento global', '0',
  (SELECT count(*) FROM cotizaciones
    WHERE origen = 'CATALOGO_PUBLICO'
      AND cupon_descuento > 0
      AND COALESCE(descuento_global_valor, 0) = 0
      AND ABS(total - (GREATEST(0, subtotal - cupon_descuento) + COALESCE(iva, 0))) < 0.01)::text;

SELECT orden, probe, esperado, obtenido,
       CASE WHEN esperado = obtenido THEN 'OK' ELSE 'FALLO' END AS resultado
  FROM _r ORDER BY orden;

-- Tipo real de items_cotizacion.adjuntos. La 156 la crea TEXT[], pero la
-- función del catálogo le inserta JSONB desde la 198: si esto dice ARRAY,
-- todo pedido del catálogo estaría fallando (revisión 2026-12-10).
SELECT data_type, udt_name
  FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'items_cotizacion' AND column_name = 'adjuntos';

-- Cotizaciones del catálogo que ya perdieron el cupón (para revisar a mano).
SELECT c.organization_id, c.numero_cotizacion, c.estado, c.venta_id,
       c.cupon_codigo, c.cupon_descuento, c.subtotal, c.total
  FROM cotizaciones c
 WHERE c.origen = 'CATALOGO_PUBLICO'
   AND c.cupon_descuento > 0
   AND COALESCE(c.descuento_global_valor, 0) = 0
 ORDER BY c.created_at DESC;

ROLLBACK;
