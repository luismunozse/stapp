-- Verificación de 457. Debe devolver 2 filas:
--   items_cotizacion | clase                   | text    | YES | NULL  | 0
--   organizations    | ingresos_solo_servicios | boolean | NO  | false | 0
SELECT c.table_name, c.column_name, c.data_type, c.is_nullable, c.column_default,
       CASE c.table_name
         WHEN 'organizations' THEN (SELECT COUNT(*) FROM organizations WHERE ingresos_solo_servicios)
         ELSE (SELECT COUNT(*) FROM items_cotizacion WHERE clase IS NOT NULL)
       END AS en_uso
FROM information_schema.columns c
WHERE c.table_schema = 'public'
  AND ((c.table_name = 'organizations' AND c.column_name = 'ingresos_solo_servicios')
    OR (c.table_name = 'items_cotizacion' AND c.column_name = 'clase'))
ORDER BY c.table_name;
