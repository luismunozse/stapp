-- Rollback de 452 (tasas de IVA del negocio). Con el codigo nuevo desplegado,
-- revertir el codigo antes: lee organizations.iva_tasas.
SET LOCAL lock_timeout = '3s';

ALTER TABLE organizations DROP COLUMN IF EXISTS iva_tasas;
