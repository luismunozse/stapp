-- Verificación de 450: la columna existe, es boolean NOT NULL DEFAULT false y
-- ninguna org quedó con el interruptor prendido. Debe devolver 1 fila:
-- boolean | NO | false | 0
SELECT c.data_type, c.is_nullable, c.column_default,
       (SELECT COUNT(*) FROM organizations WHERE pos_exige_caja_abierta) AS habilitadas
FROM information_schema.columns c
WHERE c.table_schema = 'public' AND c.table_name = 'organizations' AND c.column_name = 'pos_exige_caja_abierta';
