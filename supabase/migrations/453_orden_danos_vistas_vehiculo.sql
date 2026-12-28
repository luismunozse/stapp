-- 453: vistas 'izquierdo' y 'derecho' para el dibujo de vehículos del estado físico.
-- Solo amplía el CHECK de orden_danos.vista: ninguna fila existente queda afuera.
-- Aplicar ANTES del deploy: sin esto, marcar un daño en un costado falla.
ALTER TABLE public.orden_danos DROP CONSTRAINT IF EXISTS orden_danos_vista_check;
ALTER TABLE public.orden_danos
  ADD CONSTRAINT orden_danos_vista_check
  CHECK (vista IN ('frente', 'dorso', 'lateral', 'izquierdo', 'derecho'));
