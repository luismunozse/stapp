-- Verificación de 458 (el conteo conserva lo vendido después de contar).
-- node scripts/db-run.mjs supabase/migrations/verify/458_probes.sql   (termina en ROLLBACK)
-- Trabaja sobre una organización de prueba que crea y deshace.
-- Resultado: UN select, todo en ok = true.

BEGIN;

CREATE TEMP TABLE _r (orden INT, probe TEXT, esperado TEXT, obtenido TEXT);

INSERT INTO organizations (id, nombre, slug) VALUES ('p458-org', 'Prueba 458', 'prueba-458-probe');
INSERT INTO sucursales (id, organization_id, nombre, principal) VALUES ('p458-suc', 'p458-org', 'Centro', TRUE) ON CONFLICT DO NOTHING;
INSERT INTO users (id, email, nombre, rol, organization_id) VALUES ('p458-user', 'probe458@example.com', 'Prueba', 'ADMIN', 'p458-org');
INSERT INTO inventario (id, codigo, nombre, categoria, precio_compra, precio_venta, stock, organization_id) VALUES
  ('p458-a', 'P458A', 'Cable', 'OTROS', 60, 100, 10, 'p458-org'),
  ('p458-b', 'P458B', 'Funda', 'OTROS', 60, 100, 10, 'p458-org'),
  ('p458-c', 'P458C', 'Vidrio', 'OTROS', 60, 100, 5, 'p458-org'),
  ('p458-d', 'P458D', 'Pila', 'OTROS', 60, 100, 10, 'p458-org');

CREATE FUNCTION pg_temp.vender(p_inv TEXT, p_cant INT) RETURNS VOID LANGUAGE sql AS $$
  SELECT crear_venta_atomica(
    p_org_id => 'p458-org', p_vendedor_id => 'p458-user', p_cliente_id => NULL, p_cliente_nombre => 'Prueba',
    p_cliente_telefono => NULL, p_subtotal => p_cant * 100, p_descuento => 0, p_tipo_descuento => 'MONTO',
    p_porcentaje_descuento => 0, p_total => p_cant * 100, p_metodo_pago => 'EFECTIVO', p_observaciones => NULL,
    p_numero_referencia => NULL, p_cuotas => 1, p_recargo_porcentaje => 0, p_monto_original => p_cant * 100,
    p_items => jsonb_build_array(jsonb_build_object('inventarioId', p_inv, 'descripcion', 'Prueba', 'cantidad', p_cant,
      'precioUnitario', 100, 'subtotal', p_cant * 100, 'diasGarantia', 0)),
    p_sucursal_id => (SELECT id FROM sucursales WHERE organization_id = 'p458-org' AND principal));
$$;

-- ── Conteo global ───────────────────────────────────────────────────────────
INSERT INTO conteos_inventario (id, nombre, estado, aplicar_ajustes, organization_id) VALUES ('p458-c1', 'Global', 'EN_PROGRESO', TRUE, 'p458-org');
INSERT INTO conteos_items (id, conteo_id, inventario_id, stock_sistema, organization_id) VALUES
  ('p458-i1', 'p458-c1', 'p458-a', 10, 'p458-org'), ('p458-i2', 'p458-c1', 'p458-b', 10, 'p458-org'),
  ('p458-i3', 'p458-c1', 'p458-c', 5, 'p458-org'), ('p458-i4', 'p458-c1', 'p458-d', 10, 'p458-org');

-- a: se vende 1 ANTES de contar, se cuentan 8 (falta 1) y se venden 2 DESPUÉS.
SELECT pg_temp.vender('p458-a', 1);
UPDATE conteos_items SET stock_contado = 8 WHERE id = 'p458-i1';
SELECT pg_temp.vender('p458-a', 2);
-- b: coincide con el sistema y después se venden 3.
UPDATE conteos_items SET stock_contado = 10 WHERE id = 'p458-i2';
SELECT pg_temp.vender('p458-b', 3);
-- c: se cuentan 0 y después se venden 4 (queda 1 en sistema): no baja de 0.
UPDATE conteos_items SET stock_contado = 0 WHERE id = 'p458-i3';
SELECT pg_temp.vender('p458-c', 4);
-- d: contado antes de la 458 (sin foto): regla anterior.
UPDATE conteos_items SET stock_contado = 7 WHERE id = 'p458-i4';
UPDATE conteos_items SET foto_al_contar = FALSE WHERE id = 'p458-i4';
SELECT pg_temp.vender('p458-d', 1);

INSERT INTO _r SELECT 1, 'contar guarda el stock de ese momento', '9/-1/true',
  concat_ws('/', stock_sistema, diferencia, foto_al_contar::text) FROM conteos_items WHERE id = 'p458-i1';
UPDATE conteos_items SET observaciones = 'nota' WHERE id = 'p458-i1';
INSERT INTO _r SELECT 2, 'editar la nota no saca otra foto', '9', stock_sistema::text FROM conteos_items WHERE id = 'p458-i1';

SELECT finalizar_conteo('p458-c1', 'p458-user');

INSERT INTO _r SELECT 3, 'faltaba 1 y se vendieron 2 después: 7 - 1', '6', stock::text FROM inventario WHERE id = 'p458-a';
INSERT INTO _r SELECT 4, 'sin diferencia: solo queda la venta', '7', stock::text FROM inventario WHERE id = 'p458-b';
INSERT INTO _r SELECT 5, 'nunca queda negativo', '0', stock::text FROM inventario WHERE id = 'p458-c';
INSERT INTO _r SELECT 6, 'contado sin foto: queda en lo contado', '7', stock::text FROM inventario WHERE id = 'p458-d';
INSERT INTO _r SELECT 7, 'el detalle por depósito acompaña al total', 'true',
  bool_and(i.stock = COALESCE((SELECT SUM(d.stock) FROM inventario_depositos d WHERE d.inventario_id = i.id), i.stock))::text
  FROM inventario i WHERE i.organization_id = 'p458-org';

-- ── Conteo de un depósito ───────────────────────────────────────────────────
CREATE TEMP TABLE _d AS SELECT get_deposito_principal('p458-org') AS dep;
INSERT INTO conteos_inventario (id, nombre, estado, aplicar_ajustes, deposito_id, organization_id)
  SELECT 'p458-c2', 'Depósito', 'EN_PROGRESO', TRUE, dep, 'p458-org' FROM _d;
INSERT INTO conteos_items (id, conteo_id, inventario_id, stock_sistema, organization_id) VALUES ('p458-i5', 'p458-c2', 'p458-b', 7, 'p458-org');
UPDATE conteos_items SET stock_contado = 9 WHERE id = 'p458-i5';
SELECT pg_temp.vender('p458-b', 1);
SELECT finalizar_conteo('p458-c2', 'p458-user');
INSERT INTO _r SELECT 8, 'por depósito: 7 + 2 hallados - 1 vendido', '8/8',
  i.stock::text || '/' || d.stock::text FROM inventario i JOIN inventario_depositos d ON d.inventario_id = i.id AND d.deposito_id = (SELECT dep FROM _d) WHERE i.id = 'p458-b';

SELECT orden, probe, esperado, obtenido, (esperado IS NOT DISTINCT FROM obtenido) AS ok FROM _r ORDER BY orden;

ROLLBACK;
