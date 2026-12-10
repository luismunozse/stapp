-- ============================================================================
-- 429: cerrar a service_role las funciones de stock y de cotizaciones que
--      seguian ejecutables con la anon key, y la lectura de waitlist/newsletter
-- ============================================================================
-- Un archivo por vez: node scripts/db-run.mjs supabase/migrations/429_...sql
-- (dry-run por defecto, --apply para confirmar). Sin BEGIN/COMMIT a proposito.
-- Solo permisos: no cambia cuerpos de funciones ni datos. Aplicar DESPUES de la
-- 427 (cubre tambien sus funciones) y despues de la 423/424 del PR #751 (si
-- alguna de esas recreara una funcion con otra firma, Supabase le volveria a
-- dar EXECUTE a anon y authenticated por privilegios por defecto).
-- Auditoria 2026-12-09, seccion 4 "SQL" y hallazgo 3.39.
--
-- PROBLEMA
-- La anon key es publica (NEXT_PUBLIC_SUPABASE_ANON_KEY) y Supabase le da
-- EXECUTE a anon y authenticated sobre toda funcion nueva de public. Quedaban
-- llamables por /rest/v1/rpc/<funcion>, sin pasar por la API:
--   1. increment_cotizacion_visto (125): SECURITY DEFINER con GRANT explicito a
--      anon y authenticated. Con el id de una cotizacion cualquiera puede
--      inflarle las vistas y fijarle visto_at.
--   2. reservar_stock_catalogo y liberar_reserva_catalogo (388, 315): se les
--      saco EXECUTE a PUBLIC y anon pero no a authenticated. liberar es
--      SECURITY DEFINER: un usuario de Supabase Auth podria soltar reservas
--      ajenas (hallazgo 3.39: el rol authenticated es alcanzable si el signup
--      de Supabase Auth esta activo).
--   3. Las funciones que mueven stock (ajustes, depositos, kits, conteos,
--      recepcion de OC, lotes, series, repuestos de ordenes). Varias reciben
--      solo un id, sin organizacion (add_repuesto_inventario,
--      consumir_reservas_orden, descontar_stock_deposito...). Son SECURITY
--      INVOKER, asi que hoy las frena RLS; el permiso de ejecucion no.
--   4. ios_waitlist y newsletter_subscribers: la 395 paso el INSERT a
--      service_role, pero la politica de SELECT quedo para PUBLIC con
--      auth.role() = 'authenticated': cualquier usuario de Supabase Auth lee
--      todos los emails.
--
-- VERIFICADO EN EL CODIGO (2026-12-09)
-- Toda llamada .rpc() de la app usa supabaseAdmin (service_role); no hay
-- ninguna con la anon key. ios_waitlist y newsletter_subscribers se leen y
-- escriben solo desde /api/waitlist/ios, /api/newsletter y
-- /api/superadmin/waitlist/ios, todas con supabaseAdmin. Las funciones que se
-- llaman entre si lo hacen como el rol que ejecuta la de afuera (service_role)
-- o como owner (SECURITY DEFINER), que no dependen de estos permisos. Los
-- triggers no chequean EXECUTE.
--
-- CAMBIO
-- EXECUTE solo para service_role en esas funciones. Se buscan por NOMBRE en
-- pg_proc (todas las firmas que existan en public) en vez de escribir la firma:
-- sin base a mano no se puede confirmar la firma vigente de cada una, y un
-- REVOKE con una firma vieja aborta la migracion. Una funcion de la lista que
-- no exista se informa con NOTICE y se omite.
-- En las dos tablas: politica de SELECT a service_role y REVOKE de privilegios
-- de tabla a PUBLIC, anon y authenticated.
--
-- Mismo criterio que la 384 y la 388. El PR #456 (sin mergear) proponia lo
-- mismo para 27 funciones con firmas de octubre; esta lo reemplaza para las de
-- stock.
--
-- DRY-RUN (solo lectura): quien tiene EXECUTE hoy sobre cada funcion
--   SELECT p.oid::regprocedure AS funcion, p.prosecdef AS security_definer,
--          has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
--          has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated
--     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
--    WHERE n.nspname = 'public'
--      AND p.proname IN ('increment_cotizacion_visto', 'reservar_stock_catalogo',
--                        'liberar_reserva_catalogo', 'adjust_stock_atomic',
--                        'add_repuesto_inventario', 'transferir_stock_atomic')
--    ORDER BY 1;
-- Despues de aplicar, las columnas anon y authenticated tienen que dar false.
-- ----------------------------------------------------------------------------

SET LOCAL lock_timeout = '3s';

DO $$
DECLARE
  v_nombre  TEXT;
  v_fn      RECORD;
  v_hallada BOOLEAN;
  v_nombres TEXT[] := ARRAY[
    -- cotizaciones y catalogo publico
    'increment_cotizacion_visto',
    'reservar_stock_catalogo',
    'liberar_reserva_catalogo',
    -- stock: ajustes y detalle por deposito
    'adjust_stock_atomic',
    'aplicar_ajuste_inventario',
    'asegurar_fila_deposito',
    'descontar_stock_deposito',
    'incrementar_stock_deposito',
    'reservar_stock_deposito',
    'liberar_reserva_deposito',
    'transferir_stock_atomic',
    'get_deposito_principal',
    'get_deposito_de_sucursal',
    -- kits, consolidacion, precios
    'ensamblar_kit_atomic',
    'desensamblar_kit_atomic',
    'consolidate_inventario_items',
    'apply_precios_batch',
    -- conteos, compras, lotes y series
    'iniciar_conteo',
    'finalizar_conteo',
    'recibir_orden_compra',
    'get_next_oc_number',
    'calcular_reposicion_sugerida',
    'registrar_entrada_lote',
    'registrar_entrada_series',
    'salida_serie',
    'lotes_proximos_vencer',
    -- repuestos y reservas de ordenes
    'add_repuesto_inventario',
    'remove_repuesto_inventario',
    'consumir_reservas_orden',
    'liberar_reservas_orden',
    'registrar_devolucion_stock'
  ];
BEGIN
  FOREACH v_nombre IN ARRAY v_nombres LOOP
    v_hallada := false;
    FOR v_fn IN
      SELECT p.oid::regprocedure AS firma
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = v_nombre
    LOOP
      v_hallada := true;
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', v_fn.firma);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', v_fn.firma);
    END LOOP;
    IF NOT v_hallada THEN
      RAISE NOTICE '429: la funcion % no existe, se omite', v_nombre;
    END IF;
  END LOOP;
END $$;

-- Lectura de waitlist y newsletter: solo el servidor.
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
    IF to_regclass(format('public.%I', v_par.tabla)) IS NULL THEN
      RAISE NOTICE '429: la tabla % no existe, se omite', v_par.tabla;
      CONTINUE;
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_policies
       WHERE schemaname = 'public' AND tablename = v_par.tabla AND policyname = v_par.politica
    ) THEN
      EXECUTE format('ALTER POLICY %I ON public.%I TO service_role', v_par.politica, v_par.tabla);
    ELSE
      RAISE NOTICE '429: la politica "%" no existe en %, se omite', v_par.politica, v_par.tabla;
    END IF;
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', v_par.tabla);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', v_par.tabla);
  END LOOP;
END $$;
