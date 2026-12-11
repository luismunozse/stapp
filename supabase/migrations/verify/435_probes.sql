-- Verificación de la 435: los pedidos del catálogo pueden insertar sus líneas.
--
-- Correr DESPUÉS de aplicar la 435:  node scripts/db-run.mjs <este archivo>
-- (sin --apply: abre su propia transacción y siempre termina en ROLLBACK).
-- No crea datos. Verde = obtenido igual a esperado.

BEGIN;

CREATE TEMP TABLE _r (orden INT, probe TEXT, esperado TEXT, obtenido TEXT);

INSERT INTO _r SELECT 1, 'la función convierte adjuntos a texto', 'true',
  (pg_get_functiondef('public.crear_cotizacion_publica_atomica(jsonb, jsonb, jsonb, text)'::regprocedure)
     LIKE '%jsonb_array_elements_text%')::text;

INSERT INTO _r SELECT 2, 'ya no inserta adjuntos como jsonb', 'false',
  (pg_get_functiondef('public.crear_cotizacion_publica_atomica(jsonb, jsonb, jsonb, text)'::regprocedure)
     LIKE '%COALESCE(v_item->''adjuntos'', ''[]''::jsonb)%')::text;

INSERT INTO _r SELECT 3, 'sigue guardando el cupón como descuento fijo (434)', 'true',
  (pg_get_functiondef('public.crear_cotizacion_publica_atomica(jsonb, jsonb, jsonb, text)'::regprocedure)
     LIKE '%THEN ''fijo'' ELSE ''porcentaje''%')::text;

INSERT INTO _r SELECT 4, 'anon no puede ejecutarla', 'false',
  has_function_privilege('anon', 'public.crear_cotizacion_publica_atomica(jsonb, jsonb, jsonb, text)', 'EXECUTE')::text;

SELECT orden, probe, esperado, obtenido,
       CASE WHEN esperado = obtenido THEN 'OK' ELSE 'FALLO' END AS resultado
  FROM _r ORDER BY orden;

ROLLBACK;
