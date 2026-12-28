-- 454: vehículos con ficha propia (rubro automotor).
-- Diseño: docs/superpowers/specs/2026-12-22-vehiculos-design.md
--
-- 1. vehiculos: una fila por patente y organización; cliente opcional.
-- 2. ordenes_servicio.vehiculo_id, que completa un trigger a partir de la patente
--    (ordenes_servicio.imei). La patente entra por cinco rutas distintas.
-- 3. Carga inicial desde las órdenes que ya tienen patente.
--
-- Aplicar ANTES del deploy. Idempotente. Sin acceso de anon ni authenticated.
-- Rollback: rollback/454_rollback.sql. Verificación: verify/454_probes.sql.

SET LOCAL lock_timeout = '3s';

-- ── 1. Tabla ───────────────────────────────────────────────────────────────

-- Patente comparable. NULL si no parece una patente ("s/n", "no tiene").
CREATE OR REPLACE FUNCTION public.normalizar_patente(p_patente TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE WHEN n ~ '^[A-Z0-9]{5,10}$' AND n ~ '[0-9]' THEN n END
    FROM (SELECT upper(regexp_replace(COALESCE(p_patente, ''), '[^A-Za-z0-9]', '', 'g')) AS n) t
$$;

CREATE TABLE IF NOT EXISTS public.vehiculos (
  id              TEXT PRIMARY KEY DEFAULT generate_cuid(),
  organization_id TEXT NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  cliente_id      TEXT REFERENCES public.clientes(id) ON DELETE SET NULL,
  -- Siempre normalizada: es la clave con la que se busca y se vincula.
  patente         TEXT NOT NULL,
  tipo            TEXT,
  marca           TEXT,
  modelo          TEXT,
  anio            TEXT,
  kilometraje     INTEGER,
  combustible     TEXT,
  chasis          TEXT,
  notas           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT vehiculos_patente_check CHECK (patente ~ '^[A-Z0-9]{5,10}$' AND patente ~ '[0-9]'),
  CONSTRAINT vehiculos_kilometraje_check CHECK (kilometraje IS NULL OR kilometraje BETWEEN 0 AND 9999999),
  CONSTRAINT vehiculos_org_patente_key UNIQUE (organization_id, patente)
);

CREATE INDEX IF NOT EXISTS vehiculos_cliente_idx ON public.vehiculos (cliente_id);

ALTER TABLE public.vehiculos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vehiculos FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.vehiculos TO service_role;

-- ── 2. Vínculo con la orden ────────────────────────────────────────────────

ALTER TABLE public.ordenes_servicio
  ADD COLUMN IF NOT EXISTS vehiculo_id TEXT REFERENCES public.vehiculos(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS ordenes_servicio_vehiculo_idx
  ON public.ordenes_servicio (vehiculo_id) WHERE vehiculo_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.ordenes_vincular_vehiculo()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_patente TEXT;
  v_meta    JSONB := CASE WHEN jsonb_typeof(NEW.metadata) = 'object' THEN NEW.metadata ELSE '{}'::jsonb END;
  v_marca   TEXT := NULLIF(btrim(NEW.marca), '');
  v_modelo  TEXT;
  v_km_txt  TEXT;
  v_km      INTEGER;
BEGIN
  IF COALESCE(NEW.es_practica, false) THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM organizations WHERE id = NEW.organization_id AND rubro = 'automotor') THEN
    RETURN NEW;
  END IF;

  v_patente := normalizar_patente(NEW.imei);
  IF v_patente IS NULL THEN
    NEW.vehiculo_id := NULL;
    RETURN NEW;
  END IF;

  -- "Ford Fiesta" con marca Ford → modelo "Fiesta".
  v_modelo := NULLIF(btrim(v_meta->>'modelo'), '');
  IF v_modelo IS NULL THEN
    v_modelo := btrim(NEW.dispositivo);
    IF v_marca IS NOT NULL AND lower(left(v_modelo, length(v_marca) + 1)) = lower(v_marca) || ' ' THEN
      v_modelo := btrim(substr(v_modelo, length(v_marca) + 1));
    END IF;
    v_modelo := NULLIF(v_modelo, '');
  END IF;

  v_km_txt := regexp_replace(COALESCE(v_meta->>'kilometraje', ''), '\D', '', 'g');
  IF length(v_km_txt) BETWEEN 1 AND 7 THEN v_km := v_km_txt::integer; END IF;

  INSERT INTO vehiculos AS v
    (organization_id, cliente_id, patente, tipo, marca, modelo, anio, kilometraje, combustible, chasis)
  VALUES
    (NEW.organization_id, NEW.cliente_id, v_patente, NEW.tipo_dispositivo, v_marca, v_modelo,
     NULLIF(btrim(v_meta->>'anio'), ''), v_km,
     NULLIF(btrim(v_meta->>'combustible'), ''), NULLIF(btrim(v_meta->>'chasis'), ''))
  ON CONFLICT (organization_id, patente) DO UPDATE SET
    cliente_id  = COALESCE(v.cliente_id, EXCLUDED.cliente_id),
    tipo        = COALESCE(v.tipo, EXCLUDED.tipo),
    marca       = COALESCE(v.marca, EXCLUDED.marca),
    modelo      = COALESCE(v.modelo, EXCLUDED.modelo),
    anio        = COALESCE(v.anio, EXCLUDED.anio),
    kilometraje = GREATEST(v.kilometraje, EXCLUDED.kilometraje),
    combustible = COALESCE(v.combustible, EXCLUDED.combustible),
    chasis      = COALESCE(v.chasis, EXCLUDED.chasis),
    updated_at  = now()
  RETURNING v.id INTO NEW.vehiculo_id;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- La ficha del vehículo nunca puede impedir que se guarde una orden.
  RAISE WARNING '[vehiculos] orden % sin vincular: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.ordenes_vincular_vehiculo() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS ordenes_vincular_vehiculo ON public.ordenes_servicio;
CREATE TRIGGER ordenes_vincular_vehiculo
  BEFORE INSERT OR UPDATE OF imei ON public.ordenes_servicio
  FOR EACH ROW EXECUTE FUNCTION public.ordenes_vincular_vehiculo();

-- ── 3. Carga inicial ───────────────────────────────────────────────────────
-- De la orden más nueva a la más vieja: los datos vigentes son los últimos.

DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT o.id FROM ordenes_servicio o
      JOIN organizations org ON org.id = o.organization_id AND org.rubro = 'automotor'
     WHERE o.vehiculo_id IS NULL AND normalizar_patente(o.imei) IS NOT NULL
     ORDER BY o.fecha_ingreso DESC NULLS LAST
  LOOP
    UPDATE ordenes_servicio SET imei = imei WHERE id = r.id;
  END LOOP;
END $$;
