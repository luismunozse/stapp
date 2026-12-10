-- ============================================================================
-- Rollback de la 429 (permisos de funciones de stock, cotizaciones y listas
-- de espera)
-- ============================================================================
-- SOLO PARA EMERGENCIAS: vuelve a dejar estas funciones ejecutables con la anon
-- key publica y la lectura de waitlist/newsletter abierta a cualquier usuario
-- de Supabase Auth, que es exactamente lo que cerro la 429. Usarlo unicamente
-- si algo del servidor dejo de funcionar, y por el tiempo minimo necesario.
--
-- Restaura el estado anterior de cada funcion:
--   - increment_cotizacion_visto y las de stock: EXECUTE para PUBLIC, anon y
--     authenticated (ninguna tenia un REVOKE previo).
--   - reservar_stock_catalogo y liberar_reserva_catalogo: SOLO authenticated.
--     PUBLIC y anon ya estaban revocados por la 315/388 y siguen asi.
-- Si la 427 no se revierte, sus funciones quedan con el permiso que aca se
-- devuelve.
-- ----------------------------------------------------------------------------

SET LOCAL lock_timeout = '3s';

DO $$
DECLARE
  v_nombre TEXT;
  v_fn     RECORD;
BEGIN
  FOREACH v_nombre IN ARRAY ARRAY[
    'increment_cotizacion_visto',
    'adjust_stock_atomic', 'aplicar_ajuste_inventario', 'asegurar_fila_deposito',
    'descontar_stock_deposito', 'incrementar_stock_deposito', 'reservar_stock_deposito',
    'liberar_reserva_deposito', 'transferir_stock_atomic', 'get_deposito_principal',
    'get_deposito_de_sucursal', 'ensamblar_kit_atomic', 'desensamblar_kit_atomic',
    'consolidate_inventario_items', 'apply_precios_batch', 'iniciar_conteo',
    'finalizar_conteo', 'recibir_orden_compra', 'get_next_oc_number',
    'calcular_reposicion_sugerida', 'registrar_entrada_lote', 'registrar_entrada_series',
    'salida_serie', 'lotes_proximos_vencer', 'add_repuesto_inventario',
    'remove_repuesto_inventario', 'consumir_reservas_orden', 'liberar_reservas_orden',
    'registrar_devolucion_stock'
  ] LOOP
    FOR v_fn IN
      SELECT p.oid::regprocedure AS firma
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = v_nombre
    LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO PUBLIC, anon, authenticated', v_fn.firma);
    END LOOP;
  END LOOP;

  FOREACH v_nombre IN ARRAY ARRAY['reservar_stock_catalogo', 'liberar_reserva_catalogo'] LOOP
    FOR v_fn IN
      SELECT p.oid::regprocedure AS firma
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = v_nombre
    LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', v_fn.firma);
    END LOOP;
  END LOOP;
END $$;

DO $$
DECLARE
  v_par RECORD;
BEGIN
  FOR v_par IN
    SELECT * FROM (VALUES
      ('ios_waitlist', 'Admins pueden ver waitlist iOS'),
      ('newsletter_subscribers', 'Admins pueden ver suscriptores')
    ) AS t(tabla, politica)
  LOOP
    IF to_regclass(format('public.%I', v_par.tabla)) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('GRANT ALL ON TABLE public.%I TO anon, authenticated', v_par.tabla);
    IF EXISTS (
      SELECT 1 FROM pg_policies
       WHERE schemaname = 'public' AND tablename = v_par.tabla AND policyname = v_par.politica
    ) THEN
      EXECUTE format('ALTER POLICY %I ON public.%I TO public', v_par.politica, v_par.tabla);
    END IF;
  END LOOP;
END $$;
