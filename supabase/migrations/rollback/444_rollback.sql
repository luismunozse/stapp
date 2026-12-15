-- Rollback de garantias_cobertura_causa_evidencia (444): vuelve v_garantias a
-- la definición de la 401 y saca la tabla de fotos de reclamo, el trigger de
-- exclusiones de venta, las restricciones y las columnas nuevas.
--
-- Revertir el deploy ANTES de correr este rollback: la app de la tanda A lee y
-- escribe alcance, exclusiones, causa y reclamos_garantia_fotos.
-- OJO: borra las fotos de reclamo de la base (los archivos quedan en el bucket)
-- y las causas, alcances y exclusiones cargados.

SET LOCAL lock_timeout = '3s';

DROP VIEW IF EXISTS public.v_garantias;

CREATE VIEW public.v_garantias
WITH (security_invoker = true) AS
SELECT
  g.id,
  'REPARACION'::TEXT                                              AS origen,
  g.organization_id,
  o.sucursal_id,
  o.tecnico_id,
  NULL::TEXT                                                      AS vendedor_id,
  o.cliente_id,
  c.nombre                                                        AS cliente_nombre,
  c.telefono                                                      AS cliente_telefono,
  o.dispositivo                                                   AS descripcion,
  o.id                                                            AS orden_id,
  o.numero_orden,
  o.codigo_orden,
  o.estado::TEXT                                                  AS orden_estado,
  NULL::TEXT                                                      AS venta_id,
  NULL::INTEGER                                                   AS numero_venta,
  NULL::TEXT                                                      AS numero_garantia,
  COALESCE(o.codigo_orden, o.numero_orden::TEXT)                  AS referencia,
  g.dias_validez,
  g.fecha_inicio,
  g.fecha_vencimiento,
  (g.fecha_vencimiento AT TIME ZONE org.zona_horaria)::DATE       AS dia_vencimiento,
  g.estado::TEXT                                                  AS estado_guardado,
  FALSE                                                           AS anulada,
  (ra.id IS NOT NULL)                                             AS tiene_reclamo_abierto,
  ra.id                                                           AS reclamo_id,
  ra.estado::TEXT                                                 AS reclamo_estado,
  ra.descripcion                                                  AS reclamo_descripcion,
  ra.fecha_reclamo                                                AS reclamo_fecha,
  ra.orden_reingreso_id                                           AS reclamo_orden_reingreso_id,
  COALESCE(ro.codigo_orden, '#' || ro.numero_orden::TEXT)         AS reclamo_orden_reingreso_numero
FROM garantias g
JOIN ordenes_servicio o ON o.id = g.orden_id
JOIN organizations org  ON org.id = g.organization_id
LEFT JOIN clientes c    ON c.id = o.cliente_id
LEFT JOIN LATERAL (
  SELECT r.id, r.estado, r.descripcion, r.fecha_reclamo, r.orden_reingreso_id
    FROM reclamos_garantia r
   WHERE r.garantia_id = g.id
     AND r.estado IN ('PENDIENTE', 'EN_REVISION', 'ACEPTADO')
   ORDER BY r.fecha_reclamo DESC
   LIMIT 1
) ra ON TRUE
LEFT JOIN ordenes_servicio ro ON ro.id = ra.orden_reingreso_id
WHERE NOT o.es_practica
UNION ALL
SELECT
  gv.id,
  'VENTA'::TEXT,
  gv.organization_id,
  v.sucursal_id,
  NULL::TEXT,
  v.vendedor_id,
  v.cliente_id,
  COALESCE(c.nombre, v.cliente_nombre),
  COALESCE(c.telefono, v.cliente_telefono),
  iv.descripcion,
  NULL::TEXT,
  NULL::INTEGER,
  NULL::TEXT,
  NULL::TEXT,
  v.id,
  v.numero_venta,
  gv.numero_garantia,
  v.numero_venta::TEXT,
  gv.dias_validez,
  gv.fecha_inicio,
  gv.fecha_vencimiento,
  (gv.fecha_vencimiento AT TIME ZONE org.zona_horaria)::DATE,
  gv.estado::TEXT,
  (gv.estado = 'ANULADA' OR v.estado = 'ANULADA'),
  (ra.id IS NOT NULL),
  ra.id,
  ra.estado::TEXT,
  ra.descripcion,
  ra.fecha_reclamo,
  ra.orden_reingreso_id,
  COALESCE(ro.codigo_orden, '#' || ro.numero_orden::TEXT)
FROM garantias_venta gv
JOIN ventas v           ON v.id = gv.venta_id
JOIN items_venta iv     ON iv.id = gv.item_venta_id
JOIN organizations org  ON org.id = gv.organization_id
LEFT JOIN clientes c    ON c.id = v.cliente_id
LEFT JOIN LATERAL (
  SELECT r.id, r.estado, r.descripcion, r.fecha_reclamo, r.orden_reingreso_id
    FROM reclamos_garantia r
   WHERE r.garantia_venta_id = gv.id
     AND r.estado IN ('PENDIENTE', 'EN_REVISION', 'ACEPTADO')
   ORDER BY r.fecha_reclamo DESC
   LIMIT 1
) ra ON TRUE
LEFT JOIN ordenes_servicio ro ON ro.id = ra.orden_reingreso_id;

-- Permisos: ACL final = postgres + service_role. Mismo criterio que la 347, la 356 y la 400.
REVOKE ALL ON public.v_garantias FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.v_garantias TO service_role;

DROP TRIGGER IF EXISTS garantias_venta_exclusiones_default ON garantias_venta;
DROP FUNCTION IF EXISTS public.garantias_venta_exclusiones_default();

DROP TABLE IF EXISTS public.reclamos_garantia_fotos;
DROP FUNCTION IF EXISTS public.reclamos_garantia_fotos_org();

ALTER TABLE garantias DROP CONSTRAINT IF EXISTS garantias_alcance_check;
ALTER TABLE garantias DROP CONSTRAINT IF EXISTS garantias_exclusiones_check;
ALTER TABLE garantias_venta DROP CONSTRAINT IF EXISTS garantias_venta_exclusiones_check;
ALTER TABLE organizations DROP CONSTRAINT IF EXISTS organizations_garantia_exclusiones_default_check;
ALTER TABLE reclamos_garantia DROP CONSTRAINT IF EXISTS reclamos_garantia_causa_check;

ALTER TABLE garantias DROP COLUMN IF EXISTS alcance;
ALTER TABLE garantias DROP COLUMN IF EXISTS exclusiones;
ALTER TABLE garantias_venta DROP COLUMN IF EXISTS exclusiones;
ALTER TABLE organizations DROP COLUMN IF EXISTS garantia_exclusiones_default;
ALTER TABLE reclamos_garantia DROP COLUMN IF EXISTS causa;
