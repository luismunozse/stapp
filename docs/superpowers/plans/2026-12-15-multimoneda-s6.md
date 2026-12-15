# Multimoneda S6: órdenes

Fecha: 2026-12-15 · Spec: `docs/superpowers/specs/2026-11-11-multimoneda-design.md` (REQ-4)

## Qué entra

- Repuestos del inventario y servicios del catálogo con precio en divisa se pueden cargar en una
  orden: se convierten a moneda local con `lib/currency/convert.ts` y la línea guarda la foto de
  origen (`moneda_origen`, `precio_origen`, `tipo_cambio`).
- Repuestos y servicios manuales pueden cargarse en la divisa de la organización.
- Una sola cotización por orden: la primera línea en divisa fija `ordenes_servicio.tipo_cambio`
  (con la orden bloqueada) y las siguientes usan esa. Si se borran todas las líneas en divisa, la
  cotización vieja deja de atar y la próxima línea fija la del día.
- "Cambiar cotización" en el detalle de la orden: la de hoy o un valor manual con motivo,
  con vista previa. Recalcula desde `precio_origen`, deja `recotizaciones` y el evento interno
  `COTIZACION_CAMBIADA` (no sale en el seguimiento público). El costo de los repuestos no se
  recalcula: queda el del momento de la carga.

## Piezas

| Pieza | Archivo |
|---|---|
| Migración | `supabase/migrations/443_multimoneda_s6_ordenes.sql` |
| Probes (29) | `supabase/migrations/verify/443_probes.sql` |
| Cotización para una línea + reintento | `lib/currency/orden-divisa.server.ts` |
| Cálculo puro de la recotización | `lib/currency/recotizar-orden.ts` |
| Ruta nueva | `app/api/ordenes/[id]/cotizacion-cambio/route.ts` |
| Rutas tocadas | `app/api/ordenes/[id]/repuestos`, `app/api/ordenes/[id]/servicios` |
| UI | `components/ordenes/divisa-orden.tsx`, `cotizacion-orden.tsx`, pestañas de repuestos y servicios, buscador de inventario |

## Despliegue

1. Aplicar la 443 (compatible hacia atrás: las firmas nuevas tienen DEFAULT en los parámetros
   nuevos y un ítem en divisa sin conversión sigue rechazado).
2. Correr `verify/443_probes.sql`.
3. Mergear.

## Queda para S7

Cotizaciones/presupuestos en divisa y heredar la cotización al convertir un presupuesto en orden.
