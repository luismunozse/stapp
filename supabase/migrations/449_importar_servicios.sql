-- 449: importar servicios desde Excel/CSV.
--
-- El historial de importaciones (`importaciones.entity_type`) solo aceptaba
-- CLIENTES e INVENTARIO. La importación de servicios guarda su historial igual
-- que las otras dos, así que el enum necesita el valor nuevo. Sin esto el
-- import funciona pero el registro del historial falla (se loguea y sigue).

ALTER TYPE tipo_entidad_importacion ADD VALUE IF NOT EXISTS 'SERVICIOS';
