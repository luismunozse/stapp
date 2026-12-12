-- Rollback de la 441: quita las dos funciones (no toca datos).
DROP FUNCTION IF EXISTS sugerir_stock_minimo(TEXT, INTEGER);
DROP FUNCTION IF EXISTS bajo_stock(inventario);
NOTIFY pgrst, 'reload schema';
