-- ============================================================================
-- 436: tope de unidades por pedido del catálogo + devolución del cupón
-- ============================================================================
-- 1. Un pedido anónimo del catálogo podía pedir (y reservar) todo el stock de
--    un producto: la cantidad por línea no tenía tope. Con los topes por IP y
--    por teléfono, unos pocos pedidos alcanzaban para dejar el catálogo "sin
--    stock" durante las 48 h de la reserva. catalogo_config.max_unidades_por_producto
--    fija cuántas unidades de un mismo producto (o variante) acepta un pedido.
--    20 por defecto; el taller lo cambia en Compartir → Pedidos (1..9999).
--
-- 2. El cupón se consume al crear la solicitud (aplicar_cupon_catalogo) y nunca
--    se devolvía: una solicitud rechazada o borrada seguía contando como uso, y
--    un cupón de N usos se agotaba con pedidos falsos. Ahora, cuando una
--    cotización con cupón pasa a RECHAZADA o se borra, el uso se devuelve una
--    sola vez (cupon_devuelto_at). El vencimiento de la reserva NO devuelve el
--    cupón: la solicitud sigue viva y el taller todavía puede venderla.
-- ----------------------------------------------------------------------------

SET LOCAL lock_timeout = '3s';

ALTER TABLE catalogo_config
  ADD COLUMN IF NOT EXISTS max_unidades_por_producto INTEGER NOT NULL DEFAULT 20
    CONSTRAINT catalogo_config_max_unidades_chk CHECK (max_unidades_por_producto BETWEEN 1 AND 9999);

COMMENT ON COLUMN catalogo_config.max_unidades_por_producto IS
  'Unidades máximas de un mismo producto/variante en un pedido del catálogo público. v436.';

ALTER TABLE cotizaciones
  ADD COLUMN IF NOT EXISTS cupon_devuelto_at TIMESTAMPTZ;

COMMENT ON COLUMN cotizaciones.cupon_devuelto_at IS
  'Cuándo se devolvió el uso del cupón del catálogo (rechazo o borrado). NULL = no devuelto. v436.';

-- BEFORE UPDATE: marca la fila en el mismo UPDATE, sin un segundo UPDATE que
-- vuelva a disparar triggers. La marca hace que rechazar y después borrar
-- devuelva el uso una sola vez.
CREATE OR REPLACE FUNCTION trg_devolver_cupon_catalogo()
RETURNS TRIGGER AS $$
BEGIN
  UPDATE catalogo_cupones
  SET usos_actuales = GREATEST(0, usos_actuales - 1),
      updated_at = NOW()
  WHERE id = NEW.cupon_id;
  NEW.cupon_devuelto_at := NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_temp;

DROP TRIGGER IF EXISTS cotizaciones_devolver_cupon_catalogo ON cotizaciones;

CREATE TRIGGER cotizaciones_devolver_cupon_catalogo
  BEFORE UPDATE ON cotizaciones
  FOR EACH ROW
  WHEN (
    NEW.cupon_id IS NOT NULL
    AND NEW.cupon_devuelto_at IS NULL
    AND (
      (NEW.estado::TEXT = 'RECHAZADA' AND OLD.estado::TEXT IS DISTINCT FROM 'RECHAZADA')
      OR (NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL)
    )
  )
  EXECUTE FUNCTION trg_devolver_cupon_catalogo();

COMMENT ON FUNCTION trg_devolver_cupon_catalogo() IS
  'Devuelve el uso del cupón del catálogo cuando la cotización se rechaza o se borra, una sola vez. v436.';

REVOKE EXECUTE ON FUNCTION trg_devolver_cupon_catalogo() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION trg_devolver_cupon_catalogo() FROM anon;
