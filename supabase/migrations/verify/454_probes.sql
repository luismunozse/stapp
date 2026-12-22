-- Verificación de 454 (solo lectura).
-- Esperado: patentes = vehiculos_de_ordenes, sin_vincular = 0, abiertos = 0.
SELECT
  (SELECT count(DISTINCT (o.organization_id, normalizar_patente(o.imei)))
     FROM ordenes_servicio o JOIN organizations g ON g.id = o.organization_id AND g.rubro = 'automotor'
    WHERE normalizar_patente(o.imei) IS NOT NULL AND NOT COALESCE(o.es_practica, false)) AS patentes,
  (SELECT count(DISTINCT vehiculo_id) FROM ordenes_servicio) AS vehiculos_de_ordenes,
  (SELECT count(*) FROM ordenes_servicio o JOIN organizations g ON g.id = o.organization_id AND g.rubro = 'automotor'
    WHERE normalizar_patente(o.imei) IS NOT NULL AND o.vehiculo_id IS NULL AND NOT COALESCE(o.es_practica, false)) AS sin_vincular,
  (SELECT count(*) FROM information_schema.role_table_grants
    WHERE table_name = 'vehiculos' AND grantee IN ('anon', 'authenticated')) AS abiertos;
