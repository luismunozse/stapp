-- Verificación de 469 (el remito sigue lo cobrado en la venta).
-- node scripts/db-run.mjs supabase/migrations/verify/469_probes.sql   (termina en ROLLBACK)
-- Resultado: UN select, todo en ok = true.
-- Usa las funciones reales de la app para generar el remito y cobrar la venta.

BEGIN;

SET LOCAL statement_timeout = '30s';

CREATE TEMP TABLE _r (orden INT, probe TEXT, esperado TEXT, obtenido TEXT);
CREATE FUNCTION pg_temp.remito(p_venta TEXT) RETURNS TEXT LANGUAGE sql AS $$
  SELECT string_agg(estado_pago::text || ' ' || monto_abonado::numeric(12,2)::text, ' | ' ORDER BY numero_factura)
    FROM facturas WHERE venta_id = p_venta
$$;

INSERT INTO organizations (id, nombre, slug) VALUES ('p469-org', 'Prueba 469', 'prueba-469-probe');
INSERT INTO sucursales (id, organization_id, nombre) VALUES ('p469-suc', 'p469-org', 'Prueba 469');
INSERT INTO users (id, email, nombre, rol, organization_id)
  VALUES ('p469-user', 'p469@example.invalid', 'Prueba 469', 'ADMIN', 'p469-org');
INSERT INTO clientes (id, nombre, telefono, organization_id)
  VALUES ('p469-cli', 'Cliente 469', '1100000469', 'p469-org');

INSERT INTO ventas (id, numero_venta, cliente_id, cliente_nombre, vendedor_id, subtotal, total,
                    metodo_pago, organization_id, sucursal_id, monto_abonado, estado_pago)
SELECT 'p469-v' || n, 469000 + n, 'p469-cli', 'Cliente 469', 'p469-user', 1000, 1000,
       'EFECTIVO', 'p469-org', 'p469-suc', 0, 'PENDIENTE'
  FROM generate_series(1, 5) AS n;

-- 1 a 3: venta a pagar después, remito, pago parcial y pago final.
SELECT crear_factura_venta_atomica('p469-v1', 'P469-1', 1000, 0, 1000, 0, 'PENDIENTE', '[]'::jsonb);
INSERT INTO _r SELECT 1, 'remito de una venta sin pagar', 'PENDIENTE 0.00', pg_temp.remito('p469-v1');

SELECT registrar_pagos_venta_atomica('p469-org', 'p469-v1', 'p469-user', NULL, NULL,
  '[{"metodo":"EFECTIVO","monto":400}]'::jsonb, NULL);
INSERT INTO _r SELECT 2, 'pago parcial de la venta', 'PAGADO_PARCIAL 400.00', pg_temp.remito('p469-v1');

SELECT registrar_pagos_venta_atomica('p469-org', 'p469-v1', 'p469-user', NULL, NULL,
  '[{"metodo":"TRANSFERENCIA","monto":600}]'::jsonb, NULL);
INSERT INTO _r SELECT 3, 'la venta termina de pagarse', 'PAGADO 1000.00', pg_temp.remito('p469-v1');
INSERT INTO _r SELECT 4, 'el remito no registra pagos propios', '0', count(*)::text
  FROM pagos_parciales p JOIN facturas f ON f.id = p.factura_id WHERE f.venta_id = 'p469-v1';

-- 5 y 6: devolución que descuenta deuda. El estado de la venta no cambia (PAGADO_PARCIAL).
SELECT crear_factura_venta_atomica('p469-v2', 'P469-2', 1000, 0, 1000, 0, 'PENDIENTE', '[]'::jsonb);
SELECT registrar_pagos_venta_atomica('p469-org', 'p469-v2', 'p469-user', NULL, NULL,
  '[{"metodo":"EFECTIVO","monto":300}]'::jsonb, NULL);
INSERT INTO devoluciones_venta (venta_id, numero_devolucion, motivo, tipo, monto_devolucion, organization_id, monto_aplicado_deuda)
  VALUES ('p469-v2', 'P469-D1', 'Prueba', 'PARCIAL', 200, 'p469-org', 200);
UPDATE ventas SET estado_pago = 'PAGADO_PARCIAL' WHERE id = 'p469-v2';
INSERT INTO _r SELECT 5, 'devolución que descuenta deuda sin cambiar el estado', 'PAGADO_PARCIAL 500.00', pg_temp.remito('p469-v2');
SELECT registrar_pagos_venta_atomica('p469-org', 'p469-v2', 'p469-user', NULL, NULL,
  '[{"metodo":"EFECTIVO","monto":500}]'::jsonb, NULL);
INSERT INTO _r SELECT 6, 'devolución más pagos cubren el total', 'PAGADO 1000.00', pg_temp.remito('p469-v2');

-- 7: el remito nace con lo cobrado, aunque la API haya leído la venta antes del pago.
SELECT registrar_pagos_venta_atomica('p469-org', 'p469-v3', 'p469-user', NULL, NULL,
  '[{"metodo":"EFECTIVO","monto":250}]'::jsonb, NULL);
SELECT crear_factura_venta_atomica('p469-v3', 'P469-3', 1000, 0, 1000, 0, 'PENDIENTE', '[]'::jsonb);
INSERT INTO _r SELECT 7, 'remito generado con un dato viejo', 'PAGADO_PARCIAL 250.00', pg_temp.remito('p469-v3');

-- 8: el remito anulado no se toca y el nuevo sí se actualiza.
SELECT crear_factura_venta_atomica('p469-v4', 'P469-4a', 1000, 0, 1000, 0, 'PENDIENTE', '[]'::jsonb);
SELECT anular_factura_atomica('p469-org', (SELECT id FROM facturas WHERE numero_factura = 'P469-4a'), 'p469-user');
SELECT crear_factura_venta_atomica('p469-v4', 'P469-4b', 1000, 0, 1000, 0, 'PENDIENTE', '[]'::jsonb);
SELECT registrar_pagos_venta_atomica('p469-org', 'p469-v4', 'p469-user', NULL, NULL,
  '[{"metodo":"EFECTIVO","monto":1000}]'::jsonb, NULL);
INSERT INTO _r SELECT 8, 'remito anulado y remito vigente', 'ANULADA 0.00 | PAGADO 1000.00', pg_temp.remito('p469-v4');

-- 9: una venta sin remito se sigue cobrando igual.
SELECT registrar_pagos_venta_atomica('p469-org', 'p469-v5', 'p469-user', NULL, NULL,
  '[{"metodo":"EFECTIVO","monto":1000}]'::jsonb, NULL);
INSERT INTO _r SELECT 9, 'venta sin remito', 'PAGADO', estado_pago FROM ventas WHERE id = 'p469-v5';

-- 10 y 11: estado de la base real.
INSERT INTO _r SELECT 10, 'remitos vigentes desfasados', '0', count(*)::text
  FROM facturas f JOIN ventas v ON v.id = f.venta_id
 WHERE f.estado_pago::text <> 'ANULADA' AND v.estado::text <> 'ANULADA'
   AND f.total > 0 AND f.estado_pago::text <> v.estado_pago;
INSERT INTO _r SELECT 11, 'triggers', '2', count(*)::text
  FROM pg_trigger WHERE tgname IN ('ventas_sincroniza_remito', 'facturas_alta_sincroniza_remito_venta');

SELECT orden, probe, esperado, obtenido, esperado IS NOT DISTINCT FROM obtenido AS ok FROM _r ORDER BY orden;

ROLLBACK;
