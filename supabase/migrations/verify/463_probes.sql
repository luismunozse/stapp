-- Verificación de 463 (un presupuesto aceptado no deja stock reservado para siempre).
-- node scripts/db-run.mjs supabase/migrations/verify/463_probes.sql   (termina en ROLLBACK)
-- Trabaja sobre una organización de prueba que crea y deshace.
-- Resultado: UN select, todo en ok = true.

BEGIN;

CREATE TEMP TABLE _r (orden INT, probe TEXT, esperado TEXT, obtenido TEXT);

INSERT INTO organizations (id, nombre, slug) VALUES ('p463-org', 'Prueba 463', 'prueba-463-probe');
INSERT INTO sucursales (id, organization_id, nombre, principal) VALUES ('p463-suc', 'p463-org', 'Centro', TRUE) ON CONFLICT DO NOTHING;
INSERT INTO users (id, email, nombre, rol, organization_id) VALUES ('p463-user', 'probe463@example.com', 'Prueba', 'ADMIN', 'p463-org');
INSERT INTO clientes (id, nombre, telefono, organization_id) VALUES ('p463-cli', 'Cliente de prueba', '1100000000', 'p463-org');

-- Un caso = un producto (3 unidades), una orden y un presupuesto por 2, enviado y sin aceptar.
CREATE FUNCTION pg_temp.caso(k TEXT, p_estado TEXT DEFAULT 'EN_REPARACION', p_stock INT DEFAULT 3) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO inventario (id, codigo, nombre, categoria, precio_compra, precio_venta, stock, organization_id)
    VALUES ('p463-i-' || k, 'P463' || k, 'Pieza ' || k, 'OTROS', 60, 100, p_stock, 'p463-org');
  INSERT INTO ordenes_servicio (id, numero_orden, codigo_orden, cliente_id, dispositivo, problema_reportado, estado, organization_id, sucursal_id)
    SELECT 'p463-o-' || k, 1000 + ascii(k), 'P463' || k, 'p463-cli', 'Celular', 'No enciende', p_estado::estado_orden, 'p463-org', id
      FROM sucursales WHERE organization_id = 'p463-org' AND principal;
  INSERT INTO cotizaciones (id, orden_id, numero_cotizacion, estado, tipo, fecha_vencimiento, subtotal, iva, total, organization_id, cliente_id)
    VALUES ('p463-c-' || k, 'p463-o-' || k, 'P463-' || k, 'ENVIADA', 'ORDEN', NOW() + INTERVAL '7 days', 200, 0, 200, 'p463-org', 'p463-cli');
  INSERT INTO items_cotizacion (id, cotizacion_id, descripcion, cantidad, precio_unitario, subtotal, inventario_id)
    VALUES ('p463-it-' || k, 'p463-c-' || k, 'Pieza ' || k, 2, 100, 200, 'p463-i-' || k);
END;
$$;
-- stock / reservado, en el total y en los depósitos
CREATE FUNCTION pg_temp.foto(k TEXT) RETURNS TEXT LANGUAGE sql AS $$
  SELECT concat_ws('/', i.stock, i.stock_reservado, (SELECT SUM(d.stock) FROM inventario_depositos d WHERE d.inventario_id = i.id),
                   (SELECT SUM(d.stock_reservado) FROM inventario_depositos d WHERE d.inventario_id = i.id))
    FROM inventario i WHERE i.id = 'p463-i-' || k;
$$;
CREATE FUNCTION pg_temp.aceptar(k TEXT) RETURNS void LANGUAGE sql AS $$
  UPDATE cotizaciones SET estado = 'ACEPTADA' WHERE id = 'p463-c-' || k;
  SELECT reservar_items_cotizacion('p463-c-' || k, 'p463-user');
$$;

-- A: aceptar, cargar los dos y entregar
SELECT pg_temp.caso('a');
SELECT pg_temp.aceptar('a');
INSERT INTO _r SELECT 1, 'aceptar reserva lo del presupuesto', '3/2/3/2', pg_temp.foto('a');
SELECT add_repuesto_inventario('p463-o-a', 'p463-i-a', 2);
INSERT INTO _r SELECT 2, 'cargarlo en la orden no lo reserva otra vez', '3/2/3/2', pg_temp.foto('a');
INSERT INTO _r SELECT 3, 'la reserva ahora es de la orden', '0/2',
  concat_ws('/', (SELECT COALESCE(SUM(cantidad), 0) FROM reserva_cotizacion_pendiente('p463-c-a')), (SELECT SUM(cantidad) FROM reserva_orden_pendiente('p463-o-a')));
UPDATE ordenes_servicio SET estado = 'ENTREGADO' WHERE id = 'p463-o-a';
INSERT INTO _r SELECT 4, 'entregar descuenta una vez y no avisa', 'true/[]',
  (SELECT concat_ws('/', r->>'success', r->>'presupuestoSinCargar') FROM consumir_reservas_orden('p463-o-a', 'p463-user') r);
INSERT INTO _r SELECT 5, 'y no queda nada reservado', '1/0/1/0', pg_temp.foto('a');

-- B: las últimas unidades, apartadas por el presupuesto, se pueden cargar en su orden y no en otra
SELECT pg_temp.caso('b', 'EN_REPARACION', 2);
SELECT pg_temp.aceptar('b');
INSERT INTO _r SELECT 6, 'otra orden no puede usarlas', 'Stock insuficiente. Disponible: 0',
  add_repuesto_inventario('p463-o-a', 'p463-i-b', 1)->>'error';
INSERT INTO _r SELECT 7, 'pedir de más no pierde la reserva', 'Stock insuficiente. Disponible: 2 | 2/2/2/2',
  (add_repuesto_inventario('p463-o-b', 'p463-i-b', 3)->>'error') || ' | ' || pg_temp.foto('b');
INSERT INTO _r SELECT 8, 'su orden sí', 'true', add_repuesto_inventario('p463-o-b', 'p463-i-b', 2)->>'success';
INSERT INTO _r SELECT 9, 'y sigue habiendo dos reservadas', '2/2/2/2', pg_temp.foto('b');

-- C: el repuesto ya estaba en la orden cuando se aceptó
SELECT pg_temp.caso('c');
SELECT add_repuesto_inventario('p463-o-c', 'p463-i-c', 1);
SELECT pg_temp.aceptar('c');
INSERT INTO _r SELECT 10, 'aceptar reserva solo lo que falta', '3/2/3/2', pg_temp.foto('c');
SELECT reservar_items_cotizacion('p463-c-c', 'p463-user');
INSERT INTO _r SELECT 11, 'repetirlo no cambia nada', '3/2/3/2', pg_temp.foto('c');

-- D: entregar sin haberlo cargado en la orden
SELECT pg_temp.caso('d');
SELECT pg_temp.aceptar('d');
UPDATE ordenes_servicio SET estado = 'ENTREGADO' WHERE id = 'p463-o-d';
INSERT INTO _r SELECT 12, 'la entrega avisa qué no se cargó', 'Pieza d/2',
  (SELECT concat_ws('/', r->'presupuestoSinCargar'->0->>'nombre', r->'presupuestoSinCargar'->0->>'cantidad') FROM consumir_reservas_orden('p463-o-d', 'p463-user') r);
INSERT INTO _r SELECT 13, 'devuelve la reserva y no toca el stock', '3/0/3/0', pg_temp.foto('d');
SELECT add_repuesto_inventario('p463-o-d', 'p463-i-d', 2);
INSERT INTO _r SELECT 14, 'cargarlo después lo descuenta', '1/0/1/0', pg_temp.foto('d');

-- E: aceptado cuando la orden ya se había entregado
SELECT pg_temp.caso('e', 'ENTREGADO');
SELECT pg_temp.aceptar('e');
INSERT INTO _r SELECT 15, 'con la orden entregada no reserva', '3/0/3/0', pg_temp.foto('e');

-- F: cancelar la orden
SELECT pg_temp.caso('f');
SELECT add_repuesto_inventario('p463-o-f', 'p463-i-f', 1);
SELECT pg_temp.aceptar('f');
UPDATE ordenes_servicio SET estado = 'CANCELADO' WHERE id = 'p463-o-f';
SELECT liberar_reservas_orden('p463-o-f', 'p463-user');
INSERT INTO _r SELECT 16, 'cancelar devuelve las dos reservas', '3/0/3/0', pg_temp.foto('f');

-- G: eliminar la orden
SELECT pg_temp.caso('g');
SELECT add_repuesto_inventario('p463-o-g', 'p463-i-g', 1);
SELECT pg_temp.aceptar('g');
DELETE FROM ordenes_servicio WHERE id = 'p463-o-g';
INSERT INTO _r SELECT 17, 'eliminar la orden también', '3/0/3/0', pg_temp.foto('g');

-- H: eliminar una entregada no suelta reservas de otra orden
SELECT pg_temp.caso('h', 'EN_REPARACION', 5);
SELECT add_repuesto_inventario('p463-o-h', 'p463-i-h', 1);
UPDATE ordenes_servicio SET estado = 'ENTREGADO' WHERE id = 'p463-o-h';
SELECT consumir_reservas_orden('p463-o-h', 'p463-user');
SELECT add_repuesto_inventario('p463-o-b', 'p463-i-h', 2);
DELETE FROM ordenes_servicio WHERE id = 'p463-o-h';
INSERT INTO _r SELECT 18, 'eliminar una entregada no toca la reserva de otra', '4/2/4/2', pg_temp.foto('h');

-- I: un presupuesto sin orden sigue reservando igual
SELECT pg_temp.caso('i');
UPDATE cotizaciones SET orden_id = NULL WHERE id = 'p463-c-i';
SELECT pg_temp.aceptar('i');
INSERT INTO _r SELECT 19, 'sin orden reserva todo', '3/2/3/2', pg_temp.foto('i');
SELECT liberar_items_cotizacion('p463-c-i', 'p463-user', 'Rechazada');
INSERT INTO _r SELECT 20, 'y rechazarlo lo devuelve', '3/0/3/0', pg_temp.foto('i');

-- J: entregada sin poder descontar, y después se quita el repuesto
SELECT pg_temp.caso('j', 'EN_REPARACION', 2);
SELECT add_repuesto_inventario('p463-o-j', 'p463-i-j', 2);
UPDATE inventario_depositos SET stock_reservado = 1, stock = 1 WHERE inventario_id = 'p463-i-j';
UPDATE inventario SET stock = 1 WHERE id = 'p463-i-j';
UPDATE ordenes_servicio SET estado = 'ENTREGADO' WHERE id = 'p463-o-j';
SELECT consumir_reservas_orden('p463-o-j', 'p463-user');
SELECT remove_repuesto_inventario(id) FROM repuestos_orden WHERE orden_id = 'p463-o-j';
INSERT INTO _r SELECT 21, 'quitar uno que no se descontó no suma stock', '1/0/1/0', pg_temp.foto('j');

SELECT orden, probe, esperado, obtenido, (esperado IS NOT DISTINCT FROM obtenido) AS ok FROM _r ORDER BY orden;

ROLLBACK;
