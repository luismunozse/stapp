-- 439: uso de cada servicio del catálogo.
--
-- La pantalla de Servicios muestra en cuántas órdenes se usó cada servicio y
-- cuándo fue la última vez, y permite ordenar por "más usados". Contarlo desde
-- la API exigiría traer todas las líneas de servicios_orden de la org (que
-- pueden ser decenas de miles, y PostgREST corta en 1000 filas), así que se
-- agrega en la base.
--
-- servicios_orden no tiene organization_id: el filtro de org va por la orden.
-- Se cuentan órdenes distintas (no líneas ni cantidades): un servicio cargado
-- dos veces en la misma orden es un solo uso.
--
-- Solo service_role: la API ya resuelve la org de la sesión y la pasa como
-- parámetro; no se expone a authenticated porque el parámetro permitiría leer
-- otra org.

CREATE OR REPLACE FUNCTION servicios_uso(p_organization_id TEXT)
RETURNS TABLE (servicio_id TEXT, ordenes BIGINT, ultimo_uso TIMESTAMPTZ)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT so.servicio_id,
         COUNT(DISTINCT so.orden_id) AS ordenes,
         MAX(so.created_at)          AS ultimo_uso
  FROM servicios_orden so
  JOIN ordenes_servicio o ON o.id = so.orden_id
  WHERE o.organization_id = p_organization_id
    AND so.servicio_id IS NOT NULL
  GROUP BY so.servicio_id
$$;

REVOKE EXECUTE ON FUNCTION servicios_uso(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION servicios_uso(TEXT) TO service_role;

COMMENT ON FUNCTION servicios_uso(TEXT) IS
  'Órdenes distintas en las que se usó cada servicio del catálogo y fecha del último uso. Solo service_role; la API pasa la org de la sesión.';

-- El JOIN parte de las órdenes de la org y busca sus líneas por orden_id
-- (servicios_orden_orden_idx, de la 300); no hace falta un índice nuevo.
