-- Rollback de la 436. Saca el trigger de devolución del cupón y las dos
-- columnas. Los usos ya devueltos no se vuelven a sumar.
SET LOCAL lock_timeout = '3s';

DROP TRIGGER IF EXISTS cotizaciones_devolver_cupon_catalogo ON cotizaciones;
DROP FUNCTION IF EXISTS trg_devolver_cupon_catalogo();
ALTER TABLE cotizaciones DROP COLUMN IF EXISTS cupon_devuelto_at;
ALTER TABLE catalogo_config DROP COLUMN IF EXISTS max_unidades_por_producto;
