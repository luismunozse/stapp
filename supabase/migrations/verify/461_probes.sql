-- Verificación de 461 (repuesto cargado en una orden ya entregada).
-- node scripts/db-run.mjs supabase/migrations/verify/461_probes.sql   (termina en ROLLBACK)
-- Trabaja sobre una organización de prueba que crea y deshace.
-- Resultado: UN select, todo en ok = true.

BEGIN;

CREATE TEMP TABLE _r (orden INT, probe TEXT, esperado TEXT, obtenido TEXT);

INSERT INTO organizations (id, nombre, slug) VALUES ('p461-org', 'Prueba 461', 'prueba-461-probe');
INSERT INTO sucursales (id, organization_id, nombre, principal) VALUES ('p461-suc', 'p461-org', 'Centro', TRUE) ON CONFLICT DO NOTHING;
INSERT INTO users (id, email, nombre, rol, organization_id) VALUES ('p461-user', 'probe461@example.com', 'Prueba', 'ADMIN', 'p461-org');
INSERT INTO clientes (id, nombre, telefono, organization_id) VALUES ('p461-cli', 'Cliente de prueba', '1100000000', 'p461-org');
INSERT INTO inventario (id, codigo, nombre, categoria, precio_compra, precio_venta, stock, organization_id)
  VALUES ('p461-a', 'P461A', 'Batería', 'OTROS', 60, 100, 10, 'p461-org');
INSERT INTO ordenes_servicio (id, numero_orden, codigo_orden, cliente_id, dispositivo, problema_reportado, estado, organization_id, sucursal_id)
  SELECT v.id, v.n, v.id, 'p461-cli', 'Celular', 'No enciende', v.estado::estado_orden, 'p461-org', s.id
    FROM (VALUES ('p461-abierta', 1, 'EN_REPARACION'), ('p461-entregada', 2, 'ENTREGADO'), ('p461-cancelada', 3, 'CANCELADO')) v(id, n, estado),
         (SELECT id FROM sucursales WHERE organization_id = 'p461-org' AND principal) s;

-- stock / reservado / suma de depósitos / reservado en depósitos
CREATE FUNCTION pg_temp.foto() RETURNS TEXT LANGUAGE sql AS $$
  SELECT concat_ws('/', i.stock, i.stock_reservado, (SELECT SUM(d.stock) FROM inventario_depositos d WHERE d.inventario_id = i.id),
                   (SELECT SUM(d.stock_reservado) FROM inventario_depositos d WHERE d.inventario_id = i.id))
    FROM inventario i WHERE i.id = 'p461-a';
$$;

SELECT add_repuesto_inventario('p461-abierta', 'p461-a', 2);
INSERT INTO _r SELECT 1, 'orden abierta: reserva, no descuenta', '10/2/10/2', pg_temp.foto();
SELECT add_repuesto_inventario('p461-entregada', 'p461-a', 3);
INSERT INTO _r SELECT 2, 'orden entregada: descuenta, no reserva', '7/2/7/2', pg_temp.foto();
INSERT INTO _r SELECT 3, 'y deja la salida con el antes y el después', 'SALIDA/3/10/7',
  concat_ws('/', tipo, cantidad, stock_anterior, stock_posterior) FROM movimientos_inventario WHERE referencia_id = 'p461-entregada';
SELECT add_repuesto_inventario('p461-cancelada', 'p461-a', 1);
INSERT INTO _r SELECT 4, 'orden cancelada: no mueve nada', '7/2/7/2', pg_temp.foto();
SELECT remove_repuesto_inventario(id) FROM repuestos_orden WHERE orden_id = 'p461-entregada';
INSERT INTO _r SELECT 5, 'quitarlo de la entregada lo devuelve', '10/2/10/2', pg_temp.foto();
INSERT INTO _r SELECT 6, 'no deja cargar más de lo disponible', 'Stock insuficiente. Disponible: 8',
  add_repuesto_inventario('p461-entregada', 'p461-a', 9)->>'error';
SELECT consumir_reservas_orden('p461-abierta', 'p461-user');
INSERT INTO _r SELECT 7, 'la entrega normal sigue igual', '8/0/8/0', pg_temp.foto();

SELECT orden, probe, esperado, obtenido, (esperado IS NOT DISTINCT FROM obtenido) AS ok FROM _r ORDER BY orden;

ROLLBACK;
