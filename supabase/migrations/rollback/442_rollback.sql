-- Rollback de 442: la API vuelve a buscar con ilike (distingue tildes).
DROP FUNCTION IF EXISTS buscar_ventas_ids(TEXT, TEXT, INTEGER);
