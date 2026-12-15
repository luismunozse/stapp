-- 442: búsqueda de ventas sin distinguir tildes.
--
-- La lista de ventas buscaba con ilike, que distingue tildes: "modulo" no
-- encontraba "Módulo" ni "perez" a "Pérez". buscar_ventas_ids(org, termino)
-- devuelve las ventas de la organización (las más recientes primero, hasta
-- p_limite) cuyo cliente, observaciones, algún producto (como quedó en la
-- venta) o el código de inventario de ese producto contienen el término, sin
-- mayúsculas ni tildes. La API suma esos ids al filtro de búsqueda; el resto
-- de los filtros (vendedor, sucursal, estado, fechas) sigue en la consulta.
--
-- Los comodines de LIKE en el término (% _ \) se buscan literales.
-- unaccent() no es IMMUTABLE: por eso no hay índice; con ~7 mil ventas y ~10
-- mil ítems el recorrido es chico.
--
-- Solo service_role: la API resuelve la org de la sesión y la pasa.

CREATE OR REPLACE FUNCTION buscar_ventas_ids(
  p_organization_id TEXT,
  p_termino TEXT,
  p_limite INTEGER DEFAULT 300
)
RETURNS SETOF TEXT
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  WITH t AS (
    SELECT '%' || replace(replace(replace(lower(unaccent(btrim(p_termino))), '\', '\\'), '%', '\%'), '_', '\_') || '%' AS patron
  ),
  coinciden AS (
    SELECT v.id, v.created_at
    FROM ventas v, t
    WHERE v.organization_id = p_organization_id
      AND (
        lower(unaccent(coalesce(v.cliente_nombre, ''))) LIKE t.patron
        OR lower(unaccent(coalesce(v.observaciones, ''))) LIKE t.patron
        OR EXISTS (
          SELECT 1
          FROM items_venta i
          LEFT JOIN inventario inv ON inv.id = i.inventario_id
          WHERE i.venta_id = v.id
            AND (
              lower(unaccent(coalesce(i.descripcion, ''))) LIKE t.patron
              OR lower(unaccent(coalesce(inv.codigo, ''))) LIKE t.patron
            )
        )
      )
  )
  SELECT id FROM coinciden
  WHERE length(btrim(coalesce(p_termino, ''))) > 0
  ORDER BY created_at DESC
  LIMIT GREATEST(1, LEAST(coalesce(p_limite, 300), 1000));
$$;

REVOKE ALL ON FUNCTION buscar_ventas_ids(TEXT, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION buscar_ventas_ids(TEXT, TEXT, INTEGER) TO service_role;
