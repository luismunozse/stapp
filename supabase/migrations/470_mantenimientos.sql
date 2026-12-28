-- 470: mantenimientos programados que generan su orden solos.
-- Diseño: docs/superpowers/specs/2026-12-28-mantenimientos-automaticos-design.md
--
-- 1. mantenimientos: una fila por servicio periódico de un cliente, con su próxima fecha.
-- 2. ordenes_servicio.mantenimiento_id + mantenimiento_fecha: de cuál y de qué fecha salió la
--    orden. El índice único es lo que impide generar dos veces la misma.
--
-- Aplicar ANTES del deploy. Aditiva e idempotente. Sin acceso de anon ni authenticated.
-- Rollback: rollback/470_rollback.sql. Verificación: verify/470_probes.sql.

SET LOCAL lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS public.mantenimientos (
  id                   TEXT PRIMARY KEY DEFAULT generate_cuid(),
  organization_id      TEXT NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  cliente_id           TEXT NOT NULL REFERENCES public.clientes(id) ON DELETE CASCADE,
  sucursal_id          TEXT REFERENCES public.sucursales(id) ON DELETE SET NULL,
  servicio_id          TEXT REFERENCES public.servicios(id) ON DELETE SET NULL,
  -- Modelo del servicio (448). NULL = precio general.
  variante             TEXT,
  tipo_dispositivo     TEXT NOT NULL,
  descripcion          TEXT NOT NULL,
  -- NULL = el precio de la lista el día que se genera la orden.
  precio_fijo          NUMERIC(12,2),
  -- Moneda del servicio al fijar el precio: si después cambia, el número no se reinterpreta.
  precio_fijo_moneda   CHAR(3),
  tecnico_id           TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  -- Aparte de proxima_fecha: uno del 31 cae el 28 en febrero y en marzo vuelve al 31.
  dia_del_mes          SMALLINT NOT NULL,
  cada_meses           SMALLINT NOT NULL,
  proxima_fecha        DATE NOT NULL,
  activo               BOOLEAN NOT NULL DEFAULT true,
  -- Vencimiento del que ya se avisó que no había cupo en el plan.
  aviso_sin_cupo_fecha DATE,
  created_by           TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT mantenimientos_descripcion_check CHECK (char_length(btrim(descripcion)) BETWEEN 1 AND 120),
  CONSTRAINT mantenimientos_precio_fijo_check CHECK (precio_fijo IS NULL OR precio_fijo >= 0),
  CONSTRAINT mantenimientos_moneda_check CHECK (precio_fijo_moneda IS NULL OR precio_fijo_moneda IN ('USD', 'EUR')),
  CONSTRAINT mantenimientos_dia_check CHECK (dia_del_mes BETWEEN 1 AND 31),
  CONSTRAINT mantenimientos_frecuencia_check CHECK (cada_meses IN (1, 2, 3, 6, 12))
);

CREATE INDEX IF NOT EXISTS mantenimientos_pendientes_idx
  ON public.mantenimientos (proxima_fecha) WHERE activo;
CREATE INDEX IF NOT EXISTS mantenimientos_org_cliente_idx
  ON public.mantenimientos (organization_id, cliente_id);

ALTER TABLE public.mantenimientos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mantenimientos FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.mantenimientos TO service_role;

ALTER TABLE public.ordenes_servicio
  ADD COLUMN IF NOT EXISTS mantenimiento_id TEXT REFERENCES public.mantenimientos(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS mantenimiento_fecha DATE;

CREATE UNIQUE INDEX IF NOT EXISTS ordenes_servicio_mantenimiento_uidx
  ON public.ordenes_servicio (mantenimiento_id, mantenimiento_fecha) WHERE mantenimiento_id IS NOT NULL;

-- PostgREST tiene que enterarse de la tabla y las columnas sin reiniciar.
NOTIFY pgrst, 'reload schema';
