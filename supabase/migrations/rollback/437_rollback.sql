-- Rollback de la 437: devuelve el saldo y borra los AJUSTE de la correccion.
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT cliente_id, SUM(monto) AS total
      FROM cuenta_corriente
     WHERE tipo = 'AJUSTE'
       AND observaciones LIKE 'Corrección: saldo a favor generado por error al cobrar la orden%'
     GROUP BY cliente_id
  LOOP
    UPDATE clientes SET saldo_cuenta = saldo_cuenta - r.total WHERE id = r.cliente_id;
  END LOOP;
  DELETE FROM cuenta_corriente
   WHERE tipo = 'AJUSTE'
     AND observaciones LIKE 'Corrección: saldo a favor generado por error al cobrar la orden%';
END $$;
