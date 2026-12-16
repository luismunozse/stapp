-- Rollback de pos_exige_caja_abierta (450). El código lee la columna con
-- select("*") y la trata ausente como apagada, así que se puede sacar sin
-- desplegar nada antes.
SET LOCAL lock_timeout = '3s';

ALTER TABLE organizations DROP COLUMN IF EXISTS pos_exige_caja_abierta;
