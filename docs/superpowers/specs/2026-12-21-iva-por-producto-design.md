# IVA por producto — diseño

Fecha: 2026-12-21 · Estado: borrador para aprobación

## Intención

Un comercio Responsable Inscripto que vende, por ejemplo, celulares o notebooks
al 10,5% y accesorios o servicios al 21% hoy no puede facturarlos bien juntos:
STApp tiene una sola tasa por organización (Configuración → IVA). El pedido
vino de un cliente que configuraba el facturador de ARCA y solo veía 21%.

Objetivo: que cada producto del inventario tenga su tasa de IVA, que una venta
mezcle tasas, y que el ticket, la factura a ARCA y su anulación discriminen el
IVA por tasa.

## Metas

- Cada ítem de inventario puede tener una tasa propia; si no tiene, usa la del
  negocio ("Usa la del negocio", NULL en la base).
- La venta guarda la tasa de cada línea en el momento de vender (snapshot).
- POS, POST /api/ventas, edición de venta y totales multimoneda calculan el IVA
  por línea / por tasa.
- Factura B a ARCA con un `AlicIva` por tasa distinta.
- Anular (nota de crédito) una factura con varias tasas.
- Carga cómoda: tasa en el formulario del producto, cambio en lote desde el
  inventario y columna en el Excel de stock.

## No-metas

- Tasa por categoría (descartado por el usuario: solo por producto).
- Que el cajero cambie la tasa de una línea en el POS (descartado por el usuario).
- Presupuestos (`cotizaciones`): siguen con su IVA por presupuesto.
- Facturación interna de órdenes (`/api/facturacion/generar`): sigue con la tasa
  del negocio.
- Reportes / libro IVA por tasa (puede venir después; los datos quedan
  disponibles en las líneas).
- Notas de crédito parciales (hoy solo existe la anulación total).

## Anti-metas (sería un fracaso aunque "funcione")

- Que ARCA reciba una tasa distinta de la que se cobró.
- Que el total de una venta ya existente cambie, o que su ticket/factura se
  arme distinto que antes.
- Que el POS y el servidor vuelvan a divergir en centavos (la razón de ser de
  `lib/ventas/totales.ts`).
- Facturas con varias tasas que no se puedan anular desde STApp.

## Enfoques considerados

1. **Snapshot de la tasa en cada línea de la venta** (elegido). `items_venta`
   guarda la tasa; el detalle por tasa se deriva de las líneas cuando hace falta
   (ticket, ARCA, NC). La venta conserva sus totales `iva_neto`/`iva_monto`.
   Una sola fuente de verdad.
2. Snapshot en la línea + tabla de desglose por tasa (`venta_id, tasa, neto,
   iva`). Lectura directa para reportes, pero dos datos que deben coincidir y
   que la edición de ventas tendría que mantener. Descartado.
3. Leer la tasa del producto recién al facturar. Si la tasa cambió entre la
   venta y la factura, ARCA recibe otra tasa que la cobrada. Descartado.

El usuario eligió el 1.

## Decisiones del usuario

- La tasa se elige solo en el producto.
- El cajero no la cambia: el servidor toma la tasa del producto, no la del
  payload del POS.
- Snapshot por línea (enfoque 1).

## Diseño

### Datos (una migración, 451)

- `inventario.iva_tasa numeric NULL` — NULL = usa la del negocio. CHECK: NULL o
  una tasa admitida por el país; como mínimo `0 ≤ iva_tasa ≤ 100`. En la UI se
  ofrece `getCountryConfig(pais).ivaOptions` (AR: 0, 10,5, 21, 27).
- `items_venta.iva_tasa numeric NULL` — tasa efectiva de la línea al vender.
  NULL solo en líneas anteriores a esta migración.
- Regla de lectura en todos lados: tasa de la línea =
  `items_venta.iva_tasa ?? ventas.iva_tasa ?? 21` (lo último es lo que ya hace
  `map-venta.ts` para EXENTO sin snapshot). Así las ventas viejas se leen igual
  que hoy, sin backfill.
- `ventas.iva_tasa` conserva su significado actual: la tasa del negocio al
  momento de vender (la que toman las líneas libres). `iva_neto` e `iva_monto`
  siguen siendo los totales de la venta.
- `crear_venta_atomica` (última versión en `433_…`) recibe y graba
  `iva_tasa` por ítem. Seguir el patrón de migración/rollback/verify del repo.
- `comprobantes_fiscales` guarda el desglose por tasa que se mandó a ARCA al
  emitir (p. ej. `iva_desglose jsonb`: `[{ alicuota, neto, iva }]`). La consulta
  de ARCA no devuelve el `Iva[]` (`lib/facturacion/types.ts`), así que es la
  única forma de que la NC repita exactamente lo autorizado. *Decisión de diseño.*

### Tasa efectiva de una línea al vender

- Línea con `inventario_id`: `inventario.iva_tasa ?? tasa del negocio`, leída
  por el servidor en POST /api/ventas (ya lee el inventario para stock/costos).
- Línea libre (sin producto): tasa del negocio.
- Venta que nace de un presupuesto (`/api/cotizaciones/[id]/convertir-venta`):
  todas sus líneas graban la tasa del presupuesto (`cotizacion.iva`), no la del
  producto, porque es la que se cobró. Hoy esas ventas no graban
  `ventas.iva_tasa` y se facturan al 21% de respaldo; esto lo corrige.
  *Decisión de diseño.*
- Régimen EXENTO: la tasa no se aplica (IVA 0), como hoy; igual se graba el
  snapshot para que la factura B saque el IVA de adentro como hace hoy
  `map-venta.ts`.
- El POS recibe la tasa de cada producto en la búsqueda/carrito solo para
  mostrar totales; el servidor recalcula y compara como ya hace.

### Cálculo (`lib/ventas/totales.ts`)

- `LineaVenta` suma `ivaTasa?: number` (ausente = `fiscal.tasa`).
- `calcularTotalesVenta` mantiene el orden actual: descuento por línea →
  descuento global → IVA según régimen → redondeo de efectivo. Cambia el paso
  del IVA: se agrupa la base por tasa.
  - Descuento global: se reparte entre tasas en proporción a la base
    post-descuento de línea de cada una; el resto de centavos va al grupo más
    grande (determinístico). *Decisión de diseño.*
  - INCLUIDO: por tasa, `neto = base/(1+t)`, `iva = base − neto`.
  - ADITIVO: por tasa, `iva = base × t`; total = Σ base + Σ iva.
  - Redondeo de efectivo: al final, sobre el total, como hoy. *Decisión de diseño.*
- `VentaTotales` suma `porTasa: Array<{ tasa, base, neto, iva }>`; `neto` e
  `iva` son sus sumas. Con una sola tasa el resultado debe ser idéntico al de
  hoy al centavo (test de regresión con los casos existentes).
- Mismo cambio en `calcularTotalesMultimoneda` (`lib/currency/convert.ts`),
  que delega en `calcularTotalesVenta`.
- Edición de venta (`app/api/ventas/[id]/route.ts`, `venta-edit-form.tsx`): las
  líneas existentes conservan su snapshot; las líneas nuevas toman la tasa del
  producto al momento de editar. Como la edición pisa `ventas.iva_tasa` con la
  tasa actual del negocio (`route.ts:454`), antes de pisarla se completan las
  líneas sin snapshot con la tasa vieja de la venta, para que una venta previa
  no cambie su factura. *Decisión de diseño.*

### Ticket y pantallas

- Ticket del POS (`pos-ticket-share.tsx`, `pos-venta-exito.tsx`), checkout y
  detalle de la venta: con una sola tasa se ve como hoy ("IVA 21%: $X"); con
  varias, una línea por tasa ("IVA 21%: $X", "IVA 10,5%: $Y"). Ventas viejas
  sin snapshot por línea: como hoy.

### Factura a ARCA (`lib/facturacion/map-venta.ts`, `arca/voucher.ts`)

- `mapVentaToEmitirInput` deja de aplicar una sola `alic` a todas las líneas:
  cada ítem lleva la tasa de su línea (regla de lectura de arriba).
- Importe por línea: hoy el total se reparte en proporción al importe de cada
  línea sin IVA. Con ADITIVO y tasas mezcladas eso asigna mal el IVA, así que el
  reparto debe hacerse sobre el importe de cada línea **con su propio IVA**, o
  directamente desde `porTasa`.
- `desgloseIva` pasa de un objeto a una lista por tasa (`[{ alicuota, neto,
  iva }]`), derivada de las líneas con `calcularTotalesVenta`. Se respeta si
  cierra con el total al centavo; si no, `desglosarIva` cae al camino actual
  (agrupa por tasa, el total manda, la diferencia al grupo más grande).
- `voucher.ts` ya agrupa por tasa y no repite `AlicIva`: no cambia salvo el
  tipo de `desgloseIva`.
- Factura C (monotributo) no discrimina IVA: sin cambios.

### Anulación (`arca/nota-credito-voucher.ts`)

- Hoy `resolverAlicuota` rechaza facturas con más de una tasa en el detalle.
  Nuevo: si el comprobante tiene `iva_desglose` guardado, la NC manda ese
  `Iva[]` tal cual y valida que Σ neto y Σ IVA coincidan con lo que ARCA informa
  en la consulta (tolerancia actual de un centavo). Si no coinciden, no se
  emite y se explica, como hoy. Facturas con varias tasas sin `iva_desglose`
  no pueden existir (las mezclas nacen con esta versión).
- Una sola tasa: sin cambios. Sin detalle: inferencia actual
  (`inferirAlicuotaIva`), que solo vale para una tasa.

### Carga de la tasa

- Formulario del producto (`inventario-form.tsx`): select "IVA" con "Usa la del
  negocio (21%)" + `ivaOptions` del país. Visible si el régimen de IVA no es
  EXENTO **o** si el negocio factura como Responsable Inscripto (Factura B,
  según las credenciales de ARCA, `deriveTipo`): un RI con régimen EXENTO
  igual manda la tasa a ARCA. Oculto en los demás casos, conservando el valor.
  La misma regla vale para la acción en lote y la columna del Excel.
  *Decisión de diseño.*
- Lote (`inventario-bulk-bar.tsx` / `inventario-bulk-form.tsx`,
  `app/api/inventario/bulk`): acción "Cambiar IVA" sobre los seleccionados,
  incluida la opción de volver a "la del negocio".
- Excel de stock / alta masiva: columna opcional "IVA" (vacía = la del negocio;
  valor no admitido = error de fila con mensaje claro).
- Variantes: cada variante es un ítem de inventario y tiene su tasa; al crear
  variantes heredan la del producto base. *Decisión de diseño.*
- Configuración → IVA: el texto aclara que es la tasa del negocio y que cada
  producto puede tener la suya.

## Restricciones

- Next.js de este repo difiere del conocido: leer `node_modules/next/dist/docs/`
  antes de tocar rutas (ver AGENTS.md).
- Multitenant por subdominio: se prueba en prod tras CI verde y merge, no en
  la preview.
- PC de 14 GB: no paralelizar `tsc`.
- Toda ruta nueva bajo `app/api/ordenes/[id]` va al test de barrido (no se
  espera ninguna).
- La migración se aplica en prod con `scripts/db-run.mjs` (dry-run y luego
  `--apply`).

## Lo que queda al implementador

- Orden de los PRs (sugerido: 1) migración + cálculo + POS/ventas + ticket,
  2) ARCA + NC, 3) carga en lote y Excel). El 1 sin el 2 no puede salir solo si
  permite vender con tasas mezcladas a un negocio que factura: o van juntos o el
  selector del producto se habilita en el último PR.
- Nombres exactos de funciones y tipos, y cómo exponer `iva_tasa` en la
  búsqueda del POS.
- Tests: regresión al centavo con una sola tasa; mezcla INCLUIDO y ADITIVO con
  descuento global y redondeo; POS vs servidor iguales; NC con dos tasas;
  servidor ignora una tasa enviada por el POS.
