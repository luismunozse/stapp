-- Verificación de 460 (la devolución parcial respeta la tasa de cada línea).
-- node scripts/db-run.mjs supabase/migrations/verify/460_probes.sql   (termina en ROLLBACK)
-- Trabaja sobre una organización de prueba que crea y deshace.
-- Resultado: UN select, todo en ok = true.

BEGIN;

CREATE TEMP TABLE _r (orden INT, probe TEXT, esperado TEXT, obtenido TEXT);

INSERT INTO organizations (id, nombre, slug) VALUES ('p460-org', 'Prueba 460', 'prueba-460-probe');
INSERT INTO sucursales (id, organization_id, nombre, principal) VALUES ('p460-suc', 'p460-org', 'Centro', TRUE) ON CONFLICT DO NOTHING;
INSERT INTO users (id, email, nombre, rol, organization_id) VALUES ('p460-user', 'probe460@example.com', 'Prueba', 'ADMIN', 'p460-org');

-- Venta de dos líneas de $1.000 (la segunda con tasa propia); deja régimen y tasas como la app.
CREATE FUNCTION pg_temp.vender(p_regimen TEXT, p_total NUMERIC, p_tasa2 NUMERIC) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE v JSONB; v_id TEXT;
BEGIN
  v := crear_venta_atomica(
    p_org_id => 'p460-org', p_vendedor_id => 'p460-user', p_cliente_id => NULL, p_cliente_nombre => 'Prueba',
    p_cliente_telefono => NULL, p_subtotal => 2000, p_descuento => 0, p_tipo_descuento => 'MONTO',
    p_porcentaje_descuento => 0, p_total => p_total, p_metodo_pago => 'EFECTIVO', p_observaciones => NULL,
    p_numero_referencia => NULL, p_cuotas => 1, p_recargo_porcentaje => 0, p_monto_original => p_total,
    p_items => '[{"descripcion":"Uno","cantidad":1,"precioUnitario":1000,"subtotal":1000,"diasGarantia":0},
                 {"descripcion":"Dos","cantidad":1,"precioUnitario":1000,"subtotal":1000,"diasGarantia":0}]'::jsonb,
    p_sucursal_id => (SELECT id FROM sucursales WHERE organization_id = 'p460-org' AND principal));
  v_id := v->>'ventaId';
  UPDATE ventas SET iva_regimen = p_regimen, iva_tasa = 21 WHERE id = v_id;
  UPDATE items_venta SET iva_tasa = CASE WHEN descripcion = 'Dos' THEN p_tasa2 END WHERE venta_id = v_id;
  RETURN v_id;
END $$;

CREATE FUNCTION pg_temp.devolver(p_venta TEXT, p_desc TEXT, p_num TEXT) RETURNS TEXT LANGUAGE sql AS $$
  SELECT (registrar_devolucion_nucleo('p460-org', p_venta, 'p460-user', p_num, 'Prueba', NULL, 'EFECTIVO', NULL,
    jsonb_build_array(jsonb_build_object('itemVentaId', (SELECT id FROM items_venta WHERE venta_id = p_venta AND descripcion = p_desc),
      'cantidad', 1, 'restaurarStock', false)))->>'montoDevolucion')::numeric(12,2)::text;
$$;

CREATE TEMP TABLE _v (clave TEXT, id TEXT);
INSERT INTO _v VALUES ('mixta', pg_temp.vender('ADITIVO', 2315, 10.5)), ('una_tasa', pg_temp.vender('ADITIVO', 2420, NULL)),
                      ('incluido', pg_temp.vender('INCLUIDO', 2000, 10.5));

INSERT INTO _r SELECT 1, 'aditivo mixto: la línea al 10,5 %', '1105.00', pg_temp.devolver((SELECT id FROM _v WHERE clave = 'mixta'), 'Dos', 'P460-1');
INSERT INTO _r SELECT 2, 'el renglón guarda lo mismo que el total', '1105.00',
  (SELECT i.subtotal::numeric(12,2)::text FROM items_devolucion i JOIN devoluciones_venta d ON d.id = i.devolucion_id WHERE d.venta_id = (SELECT id FROM _v WHERE clave = 'mixta'));
INSERT INTO _r SELECT 3, 'y el resto cierra el total de la venta', '1210.00', pg_temp.devolver((SELECT id FROM _v WHERE clave = 'mixta'), 'Uno', 'P460-2');
INSERT INTO _r SELECT 4, 'aditivo con una sola tasa: igual que antes', '1210.00', pg_temp.devolver((SELECT id FROM _v WHERE clave = 'una_tasa'), 'Dos', 'P460-3');
INSERT INTO _r SELECT 5, 'IVA incluido con tasas distintas: igual que antes', '1000.00', pg_temp.devolver((SELECT id FROM _v WHERE clave = 'incluido'), 'Dos', 'P460-4');

SELECT orden, probe, esperado, obtenido, (esperado IS NOT DISTINCT FROM obtenido) AS ok FROM _r ORDER BY orden;

ROLLBACK;
