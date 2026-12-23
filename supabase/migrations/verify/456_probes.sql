-- Verificacion de 456. Crea un producto con dos series en una organizacion con sucursal
-- principal, vende una eligiendola y deshace todo. Debe terminar sin error.
BEGIN;
SET LOCAL lock_timeout = '3s';
DO $$
DECLARE
  v_org TEXT; v_suc TEXT; v_user TEXT; v_inv TEXT; v_a TEXT; v_b TEXT; v_res JSONB; v_fallo BOOLEAN := FALSE;
BEGIN
  SELECT s.organization_id, s.id, u.id INTO v_org, v_suc, v_user
    FROM sucursales s JOIN users u ON u.organization_id = s.organization_id
    JOIN organizations o ON o.id = s.organization_id
   WHERE s.principal AND s.deleted_at IS NULL AND u.rol = 'ADMIN'
   ORDER BY o.created_at DESC LIMIT 1;

  INSERT INTO inventario (codigo, nombre, categoria, organization_id, stock, precio_compra, precio_venta, trackea_series)
  VALUES ('P456', 'Prueba 456', 'Prueba', v_org, 2, 50, 100, TRUE) RETURNING id INTO v_inv;
  INSERT INTO inventario_series (organization_id, inventario_id, numero_serie, estado)
  VALUES (v_org, v_inv, 'P456-A', 'DISPONIBLE') RETURNING id INTO v_a;
  INSERT INTO inventario_series (organization_id, inventario_id, numero_serie, estado)
  VALUES (v_org, v_inv, 'P456-B', 'DISPONIBLE') RETURNING id INTO v_b;

  v_res := crear_venta_atomica(v_org, v_user, NULL, 'Prueba', NULL, 100, 0, 'MONTO', 0, 100,
    'EFECTIVO', NULL, NULL, 1, 0, 100,
    jsonb_build_array(jsonb_build_object('inventarioId', v_inv, 'descripcion', 'Prueba 456', 'cantidad', 1,
      'precioUnitario', 100, 'subtotal', 100, 'diasGarantia', 0, 'serieIds', jsonb_build_array(v_b))),
    NULL, NULL, NULL, v_suc);

  ASSERT (SELECT estado::TEXT FROM inventario_series WHERE id = v_b) = 'VENDIDO', 'la elegida queda vendida';
  ASSERT (SELECT estado::TEXT FROM inventario_series WHERE id = v_a) = 'DISPONIBLE', 'la otra sigue disponible';

  -- La misma serie no se vende dos veces.
  BEGIN
    PERFORM crear_venta_atomica(v_org, v_user, NULL, 'Prueba', NULL, 100, 0, 'MONTO', 0, 100,
      'EFECTIVO', NULL, NULL, 1, 0, 100,
      jsonb_build_array(jsonb_build_object('inventarioId', v_inv, 'descripcion', 'Prueba 456', 'cantidad', 1,
        'precioUnitario', 100, 'subtotal', 100, 'diasGarantia', 0, 'serieIds', jsonb_build_array(v_b))),
      NULL, NULL, NULL, v_suc);
  EXCEPTION WHEN SQLSTATE 'P0003' THEN v_fallo := TRUE;
  END;
  ASSERT v_fallo, 'una serie vendida se rechaza';
  RAISE NOTICE '456 OK';
END $$;
ROLLBACK;
