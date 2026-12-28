-- 459: cancelar la orden de un re-ingreso reabre el reclamo de garantia.
--
-- El reclamo aceptado solo se cerraba al entregar el re-ingreso. Si esa orden se
-- cancelaba, quedaba ACEPTADO para siempre: la garantia seguia RECLAMADA y no se
-- podia cargar otro reclamo ni otro re-ingreso.
--
-- Ahora vuelve a PENDIENTE para decidirlo de nuevo. Si la orden cancelada se
-- reactiva y el reclamo sigue sin decidir, se vuelve a vincular.
-- Tambien reabre los que hayan quedado trabados. Re-ejecutable.
-- Rollback: rollback/459_rollback.sql. Verificacion: verify/459_probes.sql.

SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.reclamos_garantia_seguir_cancelacion()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.estado::TEXT = 'CANCELADO' THEN
    UPDATE reclamos_garantia
       SET estado = 'PENDIENTE', decidido_por = NULL, fecha_decision = NULL, orden_reingreso_id = NULL
     WHERE orden_reingreso_id = NEW.id
       AND estado = 'ACEPTADO';
  ELSIF NEW.garantia_origen_id IS NOT NULL THEN
    -- Hay a lo sumo un reclamo abierto por garantia (indice unico de la 401).
    UPDATE reclamos_garantia
       SET estado = 'ACEPTADO', fecha_decision = NOW(), orden_reingreso_id = NEW.id
     WHERE garantia_id = NEW.garantia_origen_id
       AND estado IN ('PENDIENTE', 'EN_REVISION')
       AND orden_reingreso_id IS NULL;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.reclamos_garantia_seguir_cancelacion() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS reclamos_garantia_seguir_cancelacion ON ordenes_servicio;
CREATE TRIGGER reclamos_garantia_seguir_cancelacion
  AFTER UPDATE OF estado ON ordenes_servicio
  FOR EACH ROW
  WHEN (NEW.es_reingreso
        AND OLD.estado IS DISTINCT FROM NEW.estado
        AND (NEW.estado::TEXT = 'CANCELADO' OR OLD.estado::TEXT = 'CANCELADO'))
  EXECUTE FUNCTION public.reclamos_garantia_seguir_cancelacion();

UPDATE reclamos_garantia r
   SET estado = 'PENDIENTE', decidido_por = NULL, fecha_decision = NULL, orden_reingreso_id = NULL
  FROM ordenes_servicio o
 WHERE o.id = r.orden_reingreso_id
   AND o.estado::TEXT = 'CANCELADO'
   AND r.estado = 'ACEPTADO';
