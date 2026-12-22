-- Verificacion de 451 (IVA por producto). Debe devolver 3 filas (las tres columnas, nullable):
-- comprobantes_fiscales.iva_desglose | jsonb   | YES
-- inventario.iva_tasa                | numeric | YES
-- items_venta.iva_tasa               | numeric | YES
SELECT table_name || '.' || column_name AS columna, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND ((table_name = 'inventario' AND column_name = 'iva_tasa')
    OR (table_name = 'items_venta' AND column_name = 'iva_tasa')
    OR (table_name = 'comprobantes_fiscales' AND column_name = 'iva_desglose'))
ORDER BY 1;

-- Debe devolver 2 filas, ambas con acepta_ivaTasa = true: las dos funciones leen "ivaTasa".
SELECT proname, prosrc LIKE '%v_item->>''ivaTasa''%' AS acepta_ivaTasa
FROM pg_proc
WHERE pronamespace = 'public'::regnamespace
  AND proname IN ('crear_venta_atomica', 'editar_venta_atomica')
ORDER BY 1;
