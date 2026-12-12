-- Rollback de la 440: quita el campo calculado (no toca datos).
DROP FUNCTION IF EXISTS costo_por_revisar(inventario);
NOTIFY pgrst, 'reload schema';
