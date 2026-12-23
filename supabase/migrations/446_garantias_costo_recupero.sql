-- ============================================================================
-- 446_garantias_costo_recupero — cuánto cuestan las garantías y qué devuelve
--     el proveedor (tanda C)
--
-- Spec: docs/superpowers/specs/2026-12-15-garantias-decidir-costo-recupero-design.md
-- Requiere la 445 (tipo_resolucion, costo_reemplazo y devolucion_id).
--
-- 1. reclamos_proveedor (RMA)
--    Lo que se le reclama al proveedor por una pieza o un producto que falló en
--    garantía. Uno por pieza; un reclamo puede tener varios. Guarda SOLO el
--    resultado y el monto recuperado: no mueve stock ni la cuenta del proveedor
--    (decisión del dueño).
--      - organization_id lo fija un trigger desde el reclamo; el mismo trigger
--        exige que el reclamo esté aceptado y que proveedor, producto y serie
--        sean de esa organización.
--      - monto_recuperado > 0 solo en REEMPLAZADO o ACREDITADO: así "recuperado"
--        nunca suma algo que el proveedor todavía no respondió o rechazó.
--      - proveedor_nombre guarda el nombre: si después se borra el proveedor, el
--        historial sigue diciendo a quién se le reclamó.
--      - clave_idempotencia: un doble clic al cargarlo no crea dos.
--    Todos los montos, en moneda local.
--
-- 2. costos_garantias(p_org_id, p_desde, p_hasta, p_sucursal_id)
--    El costo de cada reclamo aceptado en el período (por fecha de decisión).
--    Se calcula, no se guarda:
--      REINGRESO  repuestos de la orden de re-ingreso (costo_repuestos_orden, 428)
--                 + mano de obra − lo cobrado en ese re-ingreso, mínimo 0.
--                 Mano de obra: costo_mano_obra (204) si hay horas con costo; si
--                 no, lo que se cobró de servicios en la orden ORIGINAL, marcado
--                 como estimado. Sin estimar si el re-ingreso se canceló o se
--                 entregó sin reparar (no se rehízo el trabajo) ni en una
--                 garantía de venta (no hay orden original).
--      CAMBIO     costo_reemplazo (445).
--      REINTEGRO  monto_devolucion de la devolución, si no se anuló.
--    sinDatos = true cuando el costo no se puede saber (el re-ingreso no tiene
--    orden, o la unidad entregada no tenía costo cargado): cuenta 0, y se avisa.
--    Devuelve también los RMA sin respuesta, de cualquier fecha.
--    Solo lectura. JSONB y no filas: PostgREST corta en 1000 filas sin avisar.
--
-- Sin grants a anon ni authenticated: todo pasa por service_role.
-- Idempotente. Rollback: rollback/446_rollback.sql. Verificación: verify/446_probes.sql.
-- ============================================================================

SET LOCAL lock_timeout = '3s';

-- ── 1. Reclamos al proveedor ────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.reclamos_proveedor (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  reclamo_id TEXT NOT NULL REFERENCES reclamos_garantia(id) ON DELETE CASCADE,
  proveedor_id TEXT REFERENCES proveedores(id) ON DELETE SET NULL,
  proveedor_nombre TEXT NOT NULL,
  inventario_id TEXT REFERENCES inventario(id) ON DELETE SET NULL,
  serie_id TEXT REFERENCES inventario_series(id) ON DELETE SET NULL,
  descripcion TEXT NOT NULL CHECK (btrim(descripcion) <> ''),
  estado TEXT NOT NULL DEFAULT 'PENDIENTE',
  monto_reclamado NUMERIC(12,2) CHECK (monto_reclamado >= 0),
  monto_recuperado NUMERIC(12,2) NOT NULL DEFAULT 0,
  fecha_envio DATE,
  fecha_respuesta DATE,
  notas TEXT,
  clave_idempotencia TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT reclamos_proveedor_estado_check
    CHECK (estado IN ('PENDIENTE', 'ENVIADO', 'REEMPLAZADO', 'ACREDITADO', 'RECHAZADO')),
  CONSTRAINT reclamos_proveedor_monto_check
    CHECK (monto_recuperado >= 0 AND (monto_recuperado = 0 OR estado IN ('REEMPLAZADO', 'ACREDITADO')))
);

CREATE INDEX IF NOT EXISTS reclamos_proveedor_reclamo_idx ON public.reclamos_proveedor (reclamo_id);
CREATE INDEX IF NOT EXISTS reclamos_proveedor_abiertos_idx ON public.reclamos_proveedor (organization_id)
  WHERE estado IN ('PENDIENTE', 'ENVIADO');
CREATE UNIQUE INDEX IF NOT EXISTS reclamos_proveedor_clave_uidx
  ON public.reclamos_proveedor (reclamo_id, clave_idempotencia) WHERE clave_idempotencia IS NOT NULL;

CREATE OR REPLACE FUNCTION public.reclamos_proveedor_validar()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_estado TEXT;
BEGIN
  -- La organización es la del reclamo, siempre: lo que mande quien escribe no cuenta.
  SELECT r.organization_id, r.estado::text INTO NEW.organization_id, v_estado
    FROM reclamos_garantia r WHERE r.id = NEW.reclamo_id;

  IF TG_OP = 'INSERT' AND v_estado NOT IN ('ACEPTADO', 'RESUELTO') THEN
    RAISE EXCEPTION 'RECLAMO_NO_ACEPTADO: Primero hay que aceptar el reclamo de garantía.';
  END IF;
  -- Solo si cambia: al borrar un proveedor o un producto, el SET NULL de la FK pasa por acá.
  IF NEW.proveedor_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.proveedor_id IS DISTINCT FROM OLD.proveedor_id)
     AND NOT EXISTS (SELECT 1 FROM proveedores WHERE id = NEW.proveedor_id AND organization_id = NEW.organization_id) THEN
    RAISE EXCEPTION 'PROVEEDOR_INVALIDO: Ese proveedor no existe.';
  END IF;
  IF NEW.inventario_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.inventario_id IS DISTINCT FROM OLD.inventario_id)
     AND NOT EXISTS (SELECT 1 FROM inventario WHERE id = NEW.inventario_id AND organization_id = NEW.organization_id) THEN
    RAISE EXCEPTION 'PRODUCTO_INVALIDO: Ese producto no existe.';
  END IF;
  IF NEW.serie_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.serie_id IS DISTINCT FROM OLD.serie_id)
     AND NOT EXISTS (SELECT 1 FROM inventario_series WHERE id = NEW.serie_id AND organization_id = NEW.organization_id) THEN
    RAISE EXCEPTION 'SERIE_INVALIDA: Ese número de serie no existe.';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    NEW.updated_at := NOW();
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.reclamos_proveedor_validar() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS reclamos_proveedor_validar ON public.reclamos_proveedor;
CREATE TRIGGER reclamos_proveedor_validar
  BEFORE INSERT OR UPDATE ON public.reclamos_proveedor
  FOR EACH ROW EXECUTE FUNCTION public.reclamos_proveedor_validar();

ALTER TABLE public.reclamos_proveedor ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.reclamos_proveedor FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.reclamos_proveedor TO service_role;

COMMENT ON TABLE public.reclamos_proveedor IS
  'Reclamo al proveedor (RMA) por una pieza que falló en garantía. Solo el resultado y el monto, en moneda local: no mueve stock ni cuentas. Migración 446.';

-- ── 2. Costo de las garantías ───────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.costos_garantias(
  p_org_id TEXT,
  p_desde TIMESTAMPTZ,
  p_hasta TIMESTAMPTZ,
  p_sucursal_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH base AS (
    SELECT r.id, r.estado::text AS estado, r.causa, r.tipo_resolucion, r.costo_reemplazo, r.devolucion_id,
           r.orden_reingreso_id, r.descripcion,
           COALESCE(r.fecha_decision, r.fecha_resolucion, r.fecha_reclamo) AS fecha,
           CASE WHEN r.garantia_venta_id IS NULL THEN 'REPARACION' ELSE 'VENTA' END AS origen,
           oo.id AS orden_id, COALESCE(oo.codigo_orden, '#' || oo.numero_orden) AS orden_numero, oo.tecnico_id,
           v.id AS venta_id, v.numero_venta::text AS venta_numero,
           COALESCE(oo.dispositivo, iv.descripcion) AS equipo,
           COALESCE(oo.sucursal_id, v.sucursal_id) AS sucursal_id
      FROM reclamos_garantia r
      LEFT JOIN garantias g ON g.id = r.garantia_id
      LEFT JOIN ordenes_servicio oo ON oo.id = g.orden_id
      LEFT JOIN garantias_venta gv ON gv.id = r.garantia_venta_id
      LEFT JOIN ventas v ON v.id = gv.venta_id
      LEFT JOIN items_venta iv ON iv.id = gv.item_venta_id
     WHERE r.organization_id = p_org_id
       AND r.estado IN ('ACEPTADO', 'RESUELTO')
       AND NOT COALESCE(oo.es_practica, FALSE)
       AND (p_sucursal_id IS NULL OR COALESCE(oo.sucursal_id, v.sucursal_id) = p_sucursal_id)
  ),
  partes AS (
    SELECT b.*, ro.numero AS reingreso_numero, u.nombre AS tecnico,
           COALESCE(ro.repuestos, 0) AS repuestos,
           COALESCE(NULLIF(ro.mano_obra, 0), est.monto, 0) AS mano_obra,
           (COALESCE(ro.mano_obra, 0) = 0 AND COALESCE(est.monto, 0) > 0) AS estimada,
           COALESCE(ro.cobrado, 0) AS cobrado,
           CASE b.tipo_resolucion
             WHEN 'CAMBIO' THEN COALESCE(b.costo_reemplazo, 0)
             WHEN 'REINTEGRO' THEN COALESCE((
               SELECT d.monto_devolucion FROM devoluciones_venta d
                WHERE d.id = b.devolucion_id AND NOT d.anulada), 0)
             ELSE GREATEST(COALESCE(ro.repuestos, 0) + COALESCE(NULLIF(ro.mano_obra, 0), est.monto, 0) - COALESCE(ro.cobrado, 0), 0)
           END AS costo,
           CASE b.tipo_resolucion
             WHEN 'CAMBIO' THEN b.costo_reemplazo IS NULL
             WHEN 'REINTEGRO' THEN b.devolucion_id IS NULL
             ELSE ro.id IS NULL
           END AS sin_datos
      FROM base b
      LEFT JOIN users u ON u.id = b.tecnico_id
      LEFT JOIN LATERAL (
        SELECT o.id, COALESCE(o.codigo_orden, '#' || o.numero_orden) AS numero, o.estado::text AS estado,
               COALESCE(costo_repuestos_orden(o.id), 0) AS repuestos,
               COALESCE(o.costo_mano_obra, 0) AS mano_obra,
               COALESCE(o.total_cobrado, 0) AS cobrado
          FROM ordenes_servicio o
         WHERE o.id = b.orden_reingreso_id AND o.organization_id = p_org_id
           AND b.tipo_resolucion = 'REINGRESO'
      ) ro ON TRUE
      LEFT JOIN LATERAL (
        SELECT SUM(s.cantidad * s.precio_unitario) AS monto
          FROM servicios_orden s
         WHERE s.orden_id = b.orden_id
           AND ro.id IS NOT NULL
           AND ro.estado NOT IN ('CANCELADO', 'ENTREGADO_SIN_REPARACION')
      ) est ON TRUE
     WHERE b.fecha >= p_desde AND b.fecha <= p_hasta
  )
  SELECT jsonb_build_object(
    'reclamos', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', p.id, 'fecha', p.fecha, 'estado', p.estado, 'origen', p.origen, 'causa', p.causa,
               'tipoResolucion', p.tipo_resolucion, 'descripcion', p.descripcion, 'equipo', p.equipo,
               'ordenId', p.orden_id, 'ordenNumero', p.orden_numero,
               'ventaId', p.venta_id, 'ventaNumero', p.venta_numero,
               'reingresoId', p.orden_reingreso_id, 'reingresoNumero', p.reingreso_numero,
               'tecnicoId', p.tecnico_id, 'tecnico', p.tecnico,
               'repuestos', ROUND(p.repuestos, 2), 'manoObra', ROUND(p.mano_obra, 2), 'manoObraEstimada', p.estimada,
               'cobrado', ROUND(p.cobrado, 2), 'costo', ROUND(p.costo, 2), 'sinDatos', p.sin_datos,
               'proveedores', COALESCE((
                 SELECT jsonb_agg(jsonb_build_object(
                          'proveedorId', x.proveedor_id, 'proveedor', x.proveedor_nombre, 'estado', x.estado,
                          'reclamado', x.monto_reclamado, 'recuperado', x.monto_recuperado) ORDER BY x.created_at, x.id)
                   FROM reclamos_proveedor x WHERE x.reclamo_id = p.id), '[]'::jsonb)
             ) ORDER BY p.fecha DESC, p.id)
        FROM partes p), '[]'::jsonb),
    'pendientes', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', x.id, 'reclamoId', x.reclamo_id, 'proveedor', x.proveedor_nombre, 'descripcion', x.descripcion,
               'estado', x.estado, 'reclamado', x.monto_reclamado, 'fechaEnvio', x.fecha_envio, 'creado', x.created_at,
               'ordenId', b.orden_id, 'ordenNumero', b.orden_numero, 'ventaId', b.venta_id, 'ventaNumero', b.venta_numero
             ) ORDER BY x.created_at, x.id)
        FROM reclamos_proveedor x
        JOIN base b ON b.id = x.reclamo_id
       WHERE x.organization_id = p_org_id AND x.estado IN ('PENDIENTE', 'ENVIADO')), '[]'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION public.costos_garantias(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.costos_garantias(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT) TO service_role;

COMMENT ON FUNCTION public.costos_garantias(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT) IS
  'Costo de cada reclamo de garantía aceptado en el período y RMA sin respuesta. Solo lectura. Migración 446.';
