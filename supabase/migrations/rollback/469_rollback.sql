-- Rollback de 469: el remito de una venta vuelve a quedar como estaba al
-- generarse. No deshace los remitos que ya se actualizaron: muestran lo que de
-- verdad se cobró.
SET LOCAL lock_timeout = '3s';
DROP TRIGGER IF EXISTS ventas_sincroniza_remito ON public.ventas;
DROP TRIGGER IF EXISTS facturas_alta_sincroniza_remito_venta ON public.facturas;
DROP FUNCTION IF EXISTS public.trg_ventas_sincroniza_remito();
DROP FUNCTION IF EXISTS public.trg_facturas_alta_sincroniza_remito_venta();
DROP FUNCTION IF EXISTS public.sincronizar_remito_venta(TEXT);
