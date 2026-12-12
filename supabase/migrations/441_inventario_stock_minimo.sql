-- 441: stock mínimo sugerido y filtro de bajo stock por ítem.
--
-- Casi ningún ítem tiene stock_minimo propio (11.998 de 12.142 en prod), así
-- que todos usan el umbral general de la org (5 en todas) y "Bajo stock" marca
-- la mitad del inventario: un repuesto que se usa dos veces por año con 3 en
-- stock no está "bajo". Esta migración agrega:
--
-- 1) sugerir_stock_minimo(org, dias): el consumo de cada ítem activo en los
--    últimos `dias` y un mínimo que cubre el plazo de reposición del proveedor
--    (lead_time_dias, 7 si no tiene). Consumo = ventas (VENTA, cantidad
--    negativa) + repuestos usados en órdenes (SALIDA) − anulaciones y
--    devoluciones; nunca negativo. Sin consumo, el sugerido es 0: no se avisa
--    hasta que se agota (eso ya lo cuenta "Sin stock").
--
-- 2) bajo_stock(inventario): campo calculado para el filtro de la lista. Antes
--    el filtro comparaba contra el umbral general aunque el ítem tuviera su
--    propio mínimo, y no coincidía con la card "Bajo stock".
--
-- Solo service_role: la API resuelve la org de la sesión y la pasa.

CREATE OR REPLACE FUNCTION sugerir_stock_minimo(p_organization_id TEXT, p_dias INTEGER DEFAULT 90)
RETURNS TABLE (
  inventario_id TEXT,
  consumo INTEGER,
  lead_time_dias INTEGER,
  sugerido INTEGER
)
LANGUAGE sql
STABLE
AS $$
  WITH consumo AS (
    SELECT
      m.inventario_id,
      GREATEST(0, SUM(
        CASE
          WHEN m.tipo IN ('VENTA', 'SALIDA') THEN ABS(m.cantidad)
          WHEN m.tipo IN ('ANULACION', 'DEVOLUCION') THEN -ABS(m.cantidad)
          ELSE 0
        END
      ))::INTEGER AS cantidad
    FROM movimientos_inventario m
    WHERE m.organization_id = p_organization_id
      AND m.tipo IN ('VENTA', 'SALIDA', 'ANULACION', 'DEVOLUCION')
      AND m.created_at >= NOW() - make_interval(days => GREATEST(p_dias, 1))
    GROUP BY m.inventario_id
  )
  SELECT
    i.id::TEXT,
    COALESCE(c.cantidad, 0),
    COALESCE(p.lead_time_dias, 7),
    CASE
      WHEN COALESCE(c.cantidad, 0) = 0 THEN 0
      ELSE GREATEST(1, CEIL(c.cantidad::NUMERIC / GREATEST(p_dias, 1) * COALESCE(p.lead_time_dias, 7)))::INTEGER
    END
  FROM inventario i
  LEFT JOIN consumo c ON c.inventario_id = i.id
  LEFT JOIN proveedores p ON p.id = i.proveedor_id
  WHERE i.organization_id = p_organization_id
    AND i.deleted_at IS NULL
$$;

REVOKE EXECUTE ON FUNCTION sugerir_stock_minimo(TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION sugerir_stock_minimo(TEXT, INTEGER) TO service_role;

CREATE OR REPLACE FUNCTION bajo_stock(inventario)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE($1.stock, 0) <= COALESCE(
    $1.stock_minimo,
    (SELECT o.umbral_stock_bajo FROM organizations o WHERE o.id = $1.organization_id),
    5
  )
$$;

REVOKE EXECUTE ON FUNCTION bajo_stock(inventario) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION bajo_stock(inventario) TO service_role;

NOTIFY pgrst, 'reload schema';
