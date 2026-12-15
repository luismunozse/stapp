-- Rollback de 448: quita las variantes de precio de los servicios.
-- Las órdenes ya creadas no se tocan: cada línea guarda su nombre y precio.
ALTER TABLE servicios DROP CONSTRAINT IF EXISTS servicios_variantes_es_lista;
ALTER TABLE servicios DROP COLUMN IF EXISTS variantes;
NOTIFY pgrst, 'reload schema';
