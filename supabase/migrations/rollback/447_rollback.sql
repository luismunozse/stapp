-- Rollback de la 447: vuelve a avisar en todos los estados.
ALTER TABLE organizations DROP COLUMN IF EXISTS avisos_estado_omitidos;
NOTIFY pgrst, 'reload schema';
