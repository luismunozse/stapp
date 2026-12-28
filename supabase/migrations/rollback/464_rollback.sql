-- Rollback de la 464: vuelve a reservar lo que soltó y borra sus movimientos. El total
-- vuelve exacto; el depósito, hasta donde le alcanza el stock (no admite más).

SET LOCAL lock_timeout = '3s';

DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT id, inventario_id, deposito_id, cantidad FROM movimientos_inventario
     WHERE tipo::text = 'LIBERACION_RESERVA' AND observaciones = 'Corrección 464: reserva de una orden ya cerrada'
     ORDER BY inventario_id, id
  LOOP
    UPDATE inventario SET stock_reservado = stock_reservado + r.cantidad WHERE id = r.inventario_id;
    UPDATE inventario_depositos SET stock_reservado = LEAST(stock, stock_reservado + r.cantidad)
     WHERE inventario_id = r.inventario_id AND deposito_id = r.deposito_id;
    DELETE FROM movimientos_inventario WHERE id = r.id;
  END LOOP;

  FOR r IN
    SELECT id, inventario_id, deposito_id, cantidad FROM movimientos_inventario
     WHERE observaciones = 'Corrección 464: salida que faltaba registrar'
  LOOP
    UPDATE inventario SET stock = stock + r.cantidad, stock_reservado = stock_reservado + r.cantidad WHERE id = r.inventario_id;
    UPDATE inventario_depositos SET stock = stock + r.cantidad, stock_reservado = stock_reservado + r.cantidad
     WHERE inventario_id = r.inventario_id AND deposito_id = r.deposito_id;
    DELETE FROM movimientos_inventario WHERE id = r.id;
  END LOOP;
END $$;
