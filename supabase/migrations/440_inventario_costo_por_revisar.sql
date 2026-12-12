-- 440: "costo por revisar" como campo calculado de inventario.
--
-- La lista de inventario filtra los ítems cuyo costo no es real: sin costo
-- (NULL o 0) o con un costo de relleno (la venta supera 20 veces el costo, p. ej.
-- costo $100 y venta $72.600). PostgREST no compara una columna contra otra, así
-- que la condición vive en una función que recibe la fila: PostgREST la expone
-- como campo calculado y se puede filtrar con ?costo_por_revisar=is.true.
--
-- Función y no columna generada: una columna nueva rompería cualquier INSERT
-- que copie una fila entera, y esto no necesita guardarse.
--
-- El 20 es RELACION_COSTO_SOSPECHOSO de lib/inventario/calidad-datos.ts: si
-- cambia uno, cambia el otro.

CREATE OR REPLACE FUNCTION costo_por_revisar(inventario)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT COALESCE($1.precio_compra, 0) <= 0
      OR COALESCE($1.precio_venta, 0) > $1.precio_compra * 20
$$;

REVOKE EXECUTE ON FUNCTION costo_por_revisar(inventario) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION costo_por_revisar(inventario) TO service_role;

NOTIFY pgrst, 'reload schema';
