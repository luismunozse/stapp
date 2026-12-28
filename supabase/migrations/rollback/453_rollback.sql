-- Rollback de 453. Falla a propósito si ya hay daños marcados en los costados:
-- los de recepción están firmados por el cliente y no se pueden borrar ni mover.
ALTER TABLE public.orden_danos DROP CONSTRAINT IF EXISTS orden_danos_vista_check;
ALTER TABLE public.orden_danos
  ADD CONSTRAINT orden_danos_vista_check
  CHECK (vista IN ('frente', 'dorso', 'lateral'));
