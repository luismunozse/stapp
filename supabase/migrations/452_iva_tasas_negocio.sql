-- ============================================================================
-- 452: Tasas de IVA que usa el negocio
-- ============================================================================
-- organizations.iva_tasas: las tasas (%) que el negocio eligio en
-- Configuracion > IVA y ARCA. Son las que ofrece el selector de IVA de cada
-- producto. NULL = todas las del pais (comportamiento previo). La tasa por
-- defecto sigue siendo organizations.iva_tasa.
--
-- Aditiva: la columna es NULL y el codigo viejo no la lee.
-- ============================================================================
SET LOCAL lock_timeout = '3s';

ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS iva_tasas NUMERIC[] NULL
  CONSTRAINT organizations_iva_tasas_check CHECK (
    iva_tasas IS NULL
    OR (cardinality(iva_tasas) > 0 AND 0 <= ALL (iva_tasas) AND 100 >= ALL (iva_tasas))
  );

COMMENT ON COLUMN organizations.iva_tasas IS 'Tasas de IVA (%) que usa el negocio, ofrecidas en cada producto. NULL = todas las del pais.';
