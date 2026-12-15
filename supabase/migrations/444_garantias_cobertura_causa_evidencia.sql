-- Garantías: cobertura (alcance + exclusiones), causa del reclamo, fotos del
-- reclamo y búsqueda por IMEI / número de serie.
--
-- Tanda A de docs/superpowers/specs/2026-12-15-garantias-decidir-costo-recupero-design.md.
--
-- 1. Cobertura de la garantía
--    - garantias.alcance: REPUESTO | MANO_OBRA | AMBOS, NULL = "sin especificar".
--      NINGUNA no entra: significa "no se crea garantía" y vive solo en el
--      presupuesto (ordenes_servicio.garantia_presupuesto_alcance, 399).
--      Hasta ahora la entrega pegaba el alcance como texto en garantias.notas.
--    - exclusiones (garantias y garantias_venta): códigos de un catálogo fijo,
--      el mismo que lib/garantias/cobertura.ts. Un CHECK impide códigos sueltos.
--    - organizations.garantia_exclusiones_default: las que vienen marcadas al
--      entregar y las que toma una garantía de venta al crearse.
--
-- 2. Exclusiones de venta congeladas al vender
--    Un trigger BEFORE INSERT en garantias_venta copia el default de la org
--    cuando la fila llega sin exclusiones. Así crear_venta_atomica no cambia y
--    la garantía guarda lo que regía el día de la venta.
--
-- 3. Causa del reclamo (reclamos_garantia.causa)
--    MISMA_FALLA | FALLA_REPUESTO | FALLA_NUEVA | MAL_USO | OTRA. Nullable: los
--    reclamos viejos no la tienen. La API la exige en los nuevos.
--
-- 4. reclamos_garantia_fotos
--    Fotos que se cargan al registrar un reclamo. Mismo bucket que fotos_orden
--    (FOTOS_ORDENES, path {org}/reclamos/{reclamo}/...). organization_id lo
--    fija un trigger desde el reclamo, igual que la 401 con reclamos_garantia.
--
-- 5. Backfill: el alcance de las garantías ya creadas sale del presupuesto de
--    la orden cuando lo tiene. Las demás quedan NULL. Las exclusiones viejas
--    quedan vacías: no se inventan.
--
-- 6. v_garantias suma alcance, exclusiones y serie (al final, el resto igual
--    que en la 401). serie = IMEI de la orden; en venta, las series vendidas
--    en esa línea separadas por espacio. Se recrea WITH (security_invoker =
--    true) y se repite el REVOKE/GRANT (ver la 400).
--
-- Sin grants a anon ni authenticated: todo pasa por service_role.
-- Idempotente. Rollback: rollback/444_rollback.sql. Verificación: verify/444_probes.sql.

SET LOCAL lock_timeout = '3s';

-- ── 1. Cobertura ───────────────────────────────────────────────────────────

ALTER TABLE garantias ADD COLUMN IF NOT EXISTS alcance TEXT;
ALTER TABLE garantias ADD COLUMN IF NOT EXISTS exclusiones TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE garantias_venta ADD COLUMN IF NOT EXISTS exclusiones TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS garantia_exclusiones_default TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE reclamos_garantia ADD COLUMN IF NOT EXISTS causa TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'garantias_alcance_check'
                  AND conrelid = 'public.garantias'::regclass) THEN
    ALTER TABLE garantias ADD CONSTRAINT garantias_alcance_check
      CHECK (alcance IS NULL OR alcance IN ('REPUESTO', 'MANO_OBRA', 'AMBOS'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'garantias_exclusiones_check'
                  AND conrelid = 'public.garantias'::regclass) THEN
    ALTER TABLE garantias ADD CONSTRAINT garantias_exclusiones_check
      CHECK (exclusiones <@ ARRAY['GOLPE', 'HUMEDAD', 'APERTURA_TERCEROS', 'MAL_USO_ELECTRICO']);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'garantias_venta_exclusiones_check'
                  AND conrelid = 'public.garantias_venta'::regclass) THEN
    ALTER TABLE garantias_venta ADD CONSTRAINT garantias_venta_exclusiones_check
      CHECK (exclusiones <@ ARRAY['GOLPE', 'HUMEDAD', 'APERTURA_TERCEROS', 'MAL_USO_ELECTRICO']);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'organizations_garantia_exclusiones_default_check'
                  AND conrelid = 'public.organizations'::regclass) THEN
    ALTER TABLE organizations ADD CONSTRAINT organizations_garantia_exclusiones_default_check
      CHECK (garantia_exclusiones_default <@ ARRAY['GOLPE', 'HUMEDAD', 'APERTURA_TERCEROS', 'MAL_USO_ELECTRICO']);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reclamos_garantia_causa_check'
                  AND conrelid = 'public.reclamos_garantia'::regclass) THEN
    ALTER TABLE reclamos_garantia ADD CONSTRAINT reclamos_garantia_causa_check
      CHECK (causa IS NULL OR causa IN ('MISMA_FALLA', 'FALLA_REPUESTO', 'FALLA_NUEVA', 'MAL_USO', 'OTRA'));
  END IF;
END $$;

COMMENT ON COLUMN garantias.alcance IS
  'Qué cubre: REPUESTO, MANO_OBRA o AMBOS. NULL = sin especificar. Migración 444.';
COMMENT ON COLUMN garantias.exclusiones IS
  'Qué no cubre (catálogo de lib/garantias/cobertura.ts). Migración 444.';
COMMENT ON COLUMN garantias_venta.exclusiones IS
  'Qué no cubre; al crearse toma organizations.garantia_exclusiones_default. Migración 444.';
COMMENT ON COLUMN organizations.garantia_exclusiones_default IS
  'Exclusiones de garantía por defecto (entrega y venta). Migración 444.';
COMMENT ON COLUMN reclamos_garantia.causa IS
  'Causa del reclamo. NULL en los reclamos anteriores a la 444. Migración 444.';

-- ── 2. Exclusiones de venta congeladas al vender ───────────────────────────

CREATE OR REPLACE FUNCTION public.garantias_venta_exclusiones_default()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.exclusiones IS NULL OR cardinality(NEW.exclusiones) = 0 THEN
    SELECT COALESCE(org.garantia_exclusiones_default, '{}')
      INTO NEW.exclusiones
      FROM organizations org
     WHERE org.id = NEW.organization_id;
    NEW.exclusiones := COALESCE(NEW.exclusiones, '{}');
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.garantias_venta_exclusiones_default() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS garantias_venta_exclusiones_default ON garantias_venta;
CREATE TRIGGER garantias_venta_exclusiones_default
  BEFORE INSERT ON garantias_venta
  FOR EACH ROW EXECUTE FUNCTION public.garantias_venta_exclusiones_default();

-- ── 3. Fotos del reclamo ───────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.reclamos_garantia_fotos (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  reclamo_id TEXT NOT NULL REFERENCES reclamos_garantia(id) ON DELETE CASCADE,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  storage_path TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL CHECK (size >= 0),
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS reclamos_garantia_fotos_reclamo_idx ON public.reclamos_garantia_fotos (reclamo_id);

CREATE OR REPLACE FUNCTION public.reclamos_garantia_fotos_org()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  -- La organización es la del reclamo, siempre: lo que mande quien inserta no cuenta.
  SELECT r.organization_id INTO NEW.organization_id FROM reclamos_garantia r WHERE r.id = NEW.reclamo_id;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.reclamos_garantia_fotos_org() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS reclamos_garantia_fotos_org ON reclamos_garantia_fotos;
CREATE TRIGGER reclamos_garantia_fotos_org
  BEFORE INSERT ON reclamos_garantia_fotos
  FOR EACH ROW EXECUTE FUNCTION public.reclamos_garantia_fotos_org();

ALTER TABLE public.reclamos_garantia_fotos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.reclamos_garantia_fotos FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.reclamos_garantia_fotos TO service_role;

COMMENT ON TABLE public.reclamos_garantia_fotos IS
  'Fotos cargadas al registrar un reclamo de garantía (bucket FOTOS_ORDENES). Migración 444.';

-- ── 4. Backfill del alcance ────────────────────────────────────────────────

UPDATE garantias g
   SET alcance = o.garantia_presupuesto_alcance
  FROM ordenes_servicio o
 WHERE o.id = g.orden_id
   AND g.alcance IS NULL
   AND o.garantia_presupuesto_alcance IN ('REPUESTO', 'MANO_OBRA', 'AMBOS');

-- ── 5. Vista unificada ─────────────────────────────────────────────────────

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
  COALESCE(ro.codigo_orden, '#' || ro.numero_orden::TEXT)         AS reclamo_orden_reingreso_numero,
  g.alcance                                                       AS alcance,
  g.exclusiones                                                   AS exclusiones,
  o.imei                                                          AS serie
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
  COALESCE(ro.codigo_orden, '#' || ro.numero_orden::TEXT),
  NULL::TEXT,
  gv.exclusiones,
  (SELECT string_agg(s.numero_serie, ' ' ORDER BY s.numero_serie)
     FROM inventario_series s
    WHERE s.venta_id = v.id AND s.inventario_id = iv.inventario_id)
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

COMMENT ON VIEW public.v_garantias IS
  'Garantias de reparacion (garantias) y de venta (garantias_venta) con columnas normalizadas, el reclamo '
  'abierto de cada una (reclamos_garantia, los dos origenes), la cobertura (alcance, exclusiones) y serie '
  '(IMEI de la orden o series vendidas en la linea) para buscar. dia_vencimiento es el dia calendario en la zona '
  'horaria de la org; el estado VIGENTE / POR_VENCER / VENCIDA lo deriva la API (lib/garantias). Hereda RLS '
  '(security_invoker); solo service_role la lee. OJO: CREATE OR REPLACE VIEW pierde security_invoker si no lo '
  'repite, y recrearla devuelve los grants por default (repetir el REVOKE). Migraciones 400, 401 y 444.';
