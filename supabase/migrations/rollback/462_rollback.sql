-- Rollback de la 462: devuelve el stock y la reserva de cada repuesto corregido y
-- borra sus SALIDA. Sirve mientras el taller no haya movido esas unidades después.

SET LOCAL lock_timeout = '3s';

DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT id, inventario_id, deposito_id, cantidad FROM movimientos_inventario
     WHERE tipo::text = 'SALIDA' AND observaciones = 'Corrección 462: repuesto de una orden ya entregada'
     ORDER BY inventario_id, id
  LOOP
    UPDATE inventario
       SET stock = stock + r.cantidad, stock_reservado = stock_reservado + r.cantidad
     WHERE id = r.inventario_id;
    UPDATE inventario_depositos
       SET stock = stock + r.cantidad, stock_reservado = stock_reservado + r.cantidad
     WHERE inventario_id = r.inventario_id AND deposito_id = r.deposito_id;
    DELETE FROM movimientos_inventario WHERE id = r.id;
  END LOOP;
END $$;
