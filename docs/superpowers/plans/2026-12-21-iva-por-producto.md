# IVA por producto — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cada producto del inventario tiene su tasa de IVA; una venta mezcla tasas y el ticket, la factura B a ARCA y su anulación discriminan el IVA por tasa.

**Architecture:** La tasa vive en `inventario.iva_tasa` (NULL = la del negocio) y se copia en `items_venta.iva_tasa` al vender, siempre del lado del servidor. `calcularTotalesVenta` agrupa la base por tasa y devuelve `porTasa`; un helper deriva el desglose de una venta guardada para ticket y ARCA. Al emitir se guarda en `comprobantes_fiscales.iva_desglose` el `Iva[]` mandado a ARCA, y la nota de crédito lo reusa.

**Tech Stack:** Next.js (versión del repo: leer `node_modules/next/dist/docs/` antes de tocar rutas), Supabase/Postgres (plpgsql), zod, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-iva-por-producto-design.md`

## Global Constraints

- Regla de lectura de la tasa de una línea guardada: `items_venta.iva_tasa ?? ventas.iva_tasa ?? 21`.
- Tasas admitidas en producto: `getCountryConfig(pais).ivaOptions` (AR: 0, 10,5, 21, 27) o NULL.
- El servidor nunca toma la tasa del payload del POS.
- Con una sola tasa, todo total, ticket y voucher debe salir **idéntico al centavo** a hoy.
- Migración nueva = 451, `SET LOCAL lock_timeout = '3s';` al inicio, sin BEGIN/COMMIT, con `rollback/451_rollback.sql`, `verify/451_probes.sql` y test de texto (`__tests__/*-migration.test.ts` con `__tests__/helpers/sql-text`), archivo resuelto por sufijo.
- Las funciones redefinidas copian el cuerpo **vigente** (`crear_venta_atomica` de `433_cortes_de_dia_en_zona_de_la_org.sql`, `editar_venta_atomica` de `426_editar_venta_respeta_reservas.sql`), con la misma firma, LANGUAGE y `SET search_path`; el único cambio es la columna `iva_tasa` del INSERT en `items_venta`.
- No correr `tsc` en paralelo (PC de 14 GB). Verificación: `npx vitest run <archivo>`, al final `npx tsc --noEmit` y `npm run lint`.
- Copy en español rioplatense, sin las palabras de `stapp/palabras-prohibidas`.
- Rama: `feat/iva-por-producto` desde `main`, con el commit del spec cherry-pickeado.

## Review Focus

1. **Factura C (monotributo) con productos que tienen tasa:** no se manda `Iva[]`, `ImpIVA = 0`; nada cambia. Test en Task 8.
2. **Grupo de tasa con base 0** (línea con 100% de descuento): no aparece en `porTasa` ni en `Iva[]` (ARCA rechaza `BaseImp` 0 con importe); si toda la venta es 0, se conserva el comportamiento actual (un grupo con 0). Test en Task 2 y Task 8.
3. **Presupuesto con `iva_porcentaje = 0` convertido en venta:** las líneas graban 0 y la factura B sale con alícuota Id 3 (0%), no con 21. Test en Task 5.
4. **Venta en divisa con tasas mezcladas:** `porTasa` se calcula sobre los importes locales convertidos y coincide con `totales.neto/iva`. Test en Task 2.
5. **Tasa del negocio no admitida por ARCA** (alguien escribió 19 en Configuración): la emisión sigue fallando con el mensaje actual de alícuota no soportada; los productos no pueden tener esas tasas (zod). Test en Task 10.

---

### Task 1: Migración 451

**Files:**
- Create: `supabase/migrations/451_iva_por_producto.sql`
- Create: `supabase/migrations/rollback/451_rollback.sql`
- Create: `supabase/migrations/verify/451_probes.sql`
- Test: `__tests__/iva-por-producto-migration.test.ts`

**Interfaces:**
- Produces: columnas `inventario.iva_tasa NUMERIC NULL` (CHECK `iva_tasa IS NULL OR (iva_tasa >= 0 AND iva_tasa <= 100)`), `items_venta.iva_tasa NUMERIC NULL`, `comprobantes_fiscales.iva_desglose JSONB NULL`; `crear_venta_atomica` y `editar_venta_atomica` graban `NULLIF(v_item->>'ivaTasa','')::DECIMAL` en `items_venta.iva_tasa`. Clave del ítem en `p_items`: `ivaTasa`.

- [ ] **Step 1: Test de texto** — `describe("451: …")` con: empieza con `SET LOCAL lock_timeout = '3s';` y no abre transacción; agrega las tres columnas con `ADD COLUMN IF NOT EXISTS`; el INSERT de `items_venta` en ambas funciones lista `iva_tasa` y su VALUES contiene `NULLIF(v_item->>'ivaTasa', '')::DECIMAL`; el resto del cuerpo de cada función es igual al de 433/426 salvo esa columna (comparar `collapse()` quitando la columna y el valor); el rollback borra las columnas y restaura los cuerpos de 433/426; el probe verifica las columnas y que cada función acepta `ivaTasa`.
- [ ] **Step 2:** `npx vitest run __tests__/iva-por-producto-migration.test.ts` → FAIL (archivo no existe).
- [ ] **Step 3:** Escribir migración, rollback y probes con la cabecera de comentario al estilo de `450_…` (qué, por qué, aditiva).
- [ ] **Step 4:** Mismo comando → PASS.
- [ ] **Step 5:** Commit `feat(db): 451 iva por producto`.

### Task 2: Totales por tasa

**Files:**
- Modify: `lib/ventas/totales.ts`, `lib/currency/convert.ts`
- Test: `__tests__/lib/ventas-totales.test.ts`, `__tests__/lib/currency-convert.test.ts`

**Interfaces:**
- Produces: `LineaVenta.ivaTasa?: number` (ausente = `fiscal.tasa`); `export interface IvaPorTasa { tasa: number; base: number; neto: number; iva: number }`; `VentaTotales.porTasa: IvaPorTasa[]` ordenado por tasa descendente, sin grupos de base 0 (salvo venta toda en 0: un grupo con la tasa del negocio). `neto === round2(Σ porTasa.neto)`, `iva === round2(Σ porTasa.iva)`.
- Produces: `export function repartirProporcional(totalCentavos: number, pesos: number[]): number[]` (centavos enteros, resto al peso mayor; empate → primero).

- [ ] **Step 1: Tests**
  - `regresión una tasa`: para cada caso existente del archivo, `porTasa.length === 1` y `neto/iva/total` iguales a los valores ya esperados.
  - `INCLUIDO mezcla`: líneas `{cantidad:1, precioUnitario:1210, ivaTasa:21}` y `{cantidad:1, precioUnitario:1105, ivaTasa:10.5}` → `porTasa = [{tasa:21, base:1210, neto:1000, iva:210}, {tasa:10.5, base:1105, neto:1000, iva:105}]`, `total 2315`.
  - `ADITIVO mezcla`: mismas tasas, precios 1000 y 1000 → `iva 315`, `total 2315`.
  - `descuento global prorrateado`: INCLUIDO, 1210@21 + 1105@10.5, global MONTO 231,50 → bases 1089 y 994,50 (10% cada una), Σ base = 2083,50.
  - `línea al 100% de descuento no genera grupo`.
  - `redondeo de efectivo después del IVA`: ADITIVO mezcla + `redondeoEfectivo: 10`, `roundCash` → `total 2320`, `redondeo 5`, `porTasa` sin cambios.
  - currency-convert: venta en USD con dos tasas → `totales.porTasa` sobre importes locales y Σ coincide con `totales.iva`.
- [ ] **Step 2:** `npx vitest run __tests__/lib/ventas-totales.test.ts __tests__/lib/currency-convert.test.ts` → FAIL.
- [ ] **Step 3:** Implementar en `calcularTotalesVenta`: base post-descuento de línea por tasa; descuento global en centavos repartido con `repartirProporcional` sobre esas bases; IVA por grupo con las fórmulas actuales (INCLUIDO `neto = round2(base/(1+t/100))`, `iva = base − neto`; ADITIVO `iva = round2(base·t/100)`); EXENTO → `iva 0`, `neto = base` por grupo. `convert.ts` propaga `ivaTasa` de las líneas.
- [ ] **Step 4:** Mismo comando → PASS.
- [ ] **Step 5:** Commit `feat(ventas): totales con IVA por tasa`.

### Task 3: Desglose de una venta guardada

**Files:**
- Create: `lib/ventas/iva-desglose.ts`
- Test: `__tests__/lib/ventas-iva-desglose.test.ts`

**Interfaces:**
- Consumes: `calcularTotalesVenta`, `descuentoGlobalDeVenta`, `IvaPorTasa` (Task 2).
- Produces:
  - `export function tasaDeLinea(item: { iva_tasa?: unknown }, venta: { iva_tasa?: unknown }): number` — regla global.
  - `export function desgloseIvaDeVenta(venta: VentaGuardada, items: ItemGuardado[]): IvaPorTasa[] | null` — `null` si `iva_regimen` no es INCLUIDO/ADITIVO o `iva_monto` ≤ 0. Recalcula con factor 1 desde las líneas guardadas (precio y descuento ya tienen el recargo) y ajusta para que Σ neto = `iva_neto` y Σ iva = `iva_monto` guardados (diferencia en centavos al grupo de mayor base).
  - `VentaGuardada` = `{ iva_regimen, iva_tasa, iva_neto, iva_monto, descuento, tipo_descuento, porcentaje_descuento }`; `ItemGuardado` = `{ cantidad, precio_unitario, descuento, tipo_descuento, porcentaje_descuento, iva_tasa }` (numéricos como `unknown`, se pasan por `Number`).

- [ ] **Step 1: Tests** — venta vieja (líneas sin `iva_tasa`, venta 21) → un grupo 21 igual a `iva_neto/iva_monto`; venta mezcla INCLUIDO → dos grupos que suman lo guardado; guardado con un centavo de diferencia → el ajuste cae en el grupo mayor; EXENTO → `null`; `tasaDeLinea({}, {})` → 21.
- [ ] **Step 2:** `npx vitest run __tests__/lib/ventas-iva-desglose.test.ts` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(ventas): desglose de IVA de una venta guardada`.

### Task 4: POST /api/ventas toma la tasa del producto

**Files:**
- Modify: `app/api/ventas/route.ts`
- Test: `__tests__/api/ventas-iva-por-producto.test.ts` (seguir el armado de `__tests__/api/ventas-multimoneda.test.ts`)

**Interfaces:**
- Consumes: `LineaVenta.ivaTasa`, clave `ivaTasa` de `p_items` (Task 1).
- Produces: cada ítem de `p_items` lleva `ivaTasa` (número); `ventas.iva_tasa` sigue siendo la tasa del negocio.

- [ ] **Step 1: Tests** — producto con `iva_tasa 10.5` + producto con NULL + línea libre, org INCLUIDO 21 → `p_items[*].ivaTasa = [10.5, 21, 21]` y `iva_monto` = Σ de `porTasa`; payload con `ivaTasa: 0` en una línea de producto 10,5 → se graba 10,5 (se ignora el payload); org EXENTO → `ivaTasa` igual se manda (snapshot) e `iva_monto 0`; org sin migración (select de `iva_tasa` con 42703) → todo a la tasa del negocio, sin error.
- [ ] **Step 2:** `npx vitest run __tests__/api/ventas-iva-por-producto.test.ts` → FAIL.
- [ ] **Step 3:** Agregar `iva_tasa` al select de inventario de la línea 292 (sumar `iva_tasa` y armar un `Map<id, number|null>` para todas las filas, no solo las de divisa; mantener el fallback de 42703 para la parte de moneda), descartar cualquier `ivaTasa` del body (no está en `itemSchema`; no agregarlo), poblar `ivaTasa` en las líneas antes de `calcularTotalesVenta`/`calcularTotalesMultimoneda` y en `pItems`.
- [ ] **Step 4:** → PASS; además `npx vitest run __tests__/api/ventas-multimoneda.test.ts __tests__/api/ventas-pr2.test.ts __tests__/api/ventas-pedido-catalogo.test.ts` → PASS.
- [ ] **Step 5:** Commit `feat(ventas): la línea graba la tasa del producto`.

### Task 5: Presupuesto convertido en venta

**Files:**
- Modify: `app/api/cotizaciones/[id]/convertir-venta/route.ts`
- Test: `__tests__/api/cotizaciones-convertir-venta.test.ts`

**Interfaces:**
- Produces: cada ítem de `pItems` lleva `ivaTasa: Number(cotizacion.iva_porcentaje ?? 0)`.

- [ ] **Step 1: Tests** — presupuesto con `iva_porcentaje 10.5` → todos los `p_items[*].ivaTasa === 10.5` (aunque el producto tenga 21); `iva_porcentaje 0` → `0`; el total sigue siendo `subtotal − descuento + cotizacion.iva`.
- [ ] **Step 2:** `npx vitest run __tests__/api/cotizaciones-convertir-venta.test.ts` → FAIL.
- [ ] **Step 3:** Agregar `ivaTasa` en el map de `pItems` (línea 325); sirve para el camino atómico y para el de respaldo.
- [ ] **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(cotizaciones): la venta convertida graba la tasa del presupuesto`.

### Task 6: Edición de venta

**Files:**
- Modify: `app/api/ventas/[id]/route.ts`, `components/ventas/venta-edit-form.tsx`
- Test: `__tests__/api/editar-venta-totales.test.ts`

**Interfaces:**
- Consumes: `tasaDeLinea` (Task 3), `IvaPorTasa`.
- Produces: tasa de cada línea editada = si la venta ya tenía una línea con ese `inventario_id`, `tasaDeLinea(esaLínea, ventaVieja)`; si es un producto nuevo en la venta, `inventario.iva_tasa ?? tasa actual del negocio`; línea libre, `ventaVieja.iva_tasa ?? tasa actual`. Cada ítem de `editar_venta_atomica` lleva `ivaTasa`.

- [ ] **Step 1: Tests** — venta vieja sin snapshot a 21, negocio ahora en 10,5, se edita la cantidad → las líneas quedan con 21 y el IVA no cambia de tasa; se agrega un producto con `iva_tasa 10.5` → esa línea 10,5 y totales por tasa; se agrega línea libre → tasa vieja de la venta.
- [ ] **Step 2:** `npx vitest run __tests__/api/editar-venta-totales.test.ts` → FAIL.
- [ ] **Step 3:** Implementar en la ruta (carga `iva_tasa` del inventario de los productos nuevos). En `venta-edit-form.tsx` la vista previa usa la tasa de cada línea (viene en `items_venta.iva_tasa` del GET; producto nuevo: la del buscador, Task 7) y muestra una fila de IVA por tasa con `lineasIva` (Task 7).
- [ ] **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(ventas): la edición conserva la tasa de cada línea`.

### Task 7: POS — tasa en el carrito y filas de IVA por tasa

**Files:**
- Create: `lib/ventas/lineas-iva.ts`
- Modify: `app/api/inventario/search/route.ts`, `app/api/inventario/barcode/route.ts`, `components/pos/pos-types.ts`, `components/pos/pos-product-search.tsx`, `components/pos/pos-terminal.tsx`, `components/pos/pos-cart.tsx`, `components/pos/pos-checkout-dialog.tsx`
- Test: `__tests__/lib/ventas-lineas-iva.test.ts`, el test existente del carrito/checkout del POS que cubre la fila de IVA (buscar `IVA (` en `__tests__/components`)

**Interfaces:**
- Consumes: `IvaPorTasa`, `VentaTotales.porTasa`.
- Produces: `export function lineasIva(porTasa: IvaPorTasa[], regimen: IvaRegimen): Array<{ label: string; monto: number }>` — una fila por tasa: ADITIVO `"IVA 21%"`, INCLUIDO `"IVA incluido 21%"`; tasa con coma decimal (`"10,5%"`). `PosCartItem.ivaTasa: number | null` (null = la del negocio).

- [ ] **Step 1: Tests** — `lineasIva` con un grupo → una fila con el formato actual de cada pantalla; con dos → dos filas ordenadas 21, 10,5; `computeVentaTotals` con carrito de dos tasas usa `ivaTasa ?? fiscal.tasa`; el render del carrito muestra "IVA 21%" e "IVA 10,5%".
- [ ] **Step 2:** `npx vitest run __tests__/lib/ventas-lineas-iva.test.ts <test del carrito>` → FAIL.
- [ ] **Step 3:** Sumar `iva_tasa` a los selects de search y barcode; mapearlo a `PosCartItem.ivaTasa` al agregar al carrito; `computeVentaTotals` pasa `ivaTasa: item.ivaTasa ?? undefined`; reemplazar los `IVA (${fiscal?.tasa}%)` de `pos-cart.tsx:783` y `pos-checkout-dialog.tsx:511` por las filas de `lineasIva`. El payload del POS **no** manda la tasa.
- [ ] **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(pos): IVA por tasa en el carrito`.

### Task 8: Tickets y detalle de venta

**Files:**
- Modify: `lib/db-utils.ts`, `lib/escpos.ts`, `components/pos/ticket-html.ts`, `components/pos/pos-ticket-share.tsx`, `components/pos/pos-venta-exito.tsx`
- Test: `__tests__/lib/escpos-ticket-venta.test.ts`, test de `ticket-html` existente (buscar `ticket-html` en `__tests__`)

**Interfaces:**
- Consumes: `desgloseIvaDeVenta` (Task 3), `lineasIva` (Task 7).
- Produces: el objeto de venta que arma `lib/db-utils.ts` (cerca de la línea 393) suma `ivaPorTasa: IvaPorTasa[] | null`; `escpos` y `ticket-html` aceptan `ivaPorTasa?: IvaPorTasa[] | null` y, si viene con más de un grupo, imprimen una línea por tasa; si no, la línea actual sin cambios.

- [ ] **Step 1: Tests** — ticket ESC/POS de venta vieja: bytes idénticos al snapshot actual; venta con dos tasas INCLUIDO: líneas `IVA incluido (21%):` y `IVA incluido (10,5%):` con sus montos; ADITIVO análogo; ticket HTML igual.
- [ ] **Step 2:** `npx vitest run __tests__/lib/escpos-ticket-venta.test.ts <test ticket-html>` → FAIL.
- [ ] **Step 3:** Implementar; `pos-ticket-share.tsx` y `pos-venta-exito.tsx` usan `ivaPorTasa` cuando viene.
- [ ] **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(ventas): ticket con IVA por tasa`.

### Task 9: Factura B a ARCA con varias tasas y foto del desglose

**Files:**
- Modify: `lib/facturacion/types.ts`, `lib/facturacion/map-venta.ts`, `lib/facturacion/arca/voucher.ts`, `lib/facturacion/comprobante-columns.ts`
- Test: `__tests__/lib/facturacion-map-venta.test.ts`, `__tests__/lib/facturacion-arca-voucher.test.ts`

**Interfaces:**
- Consumes: `tasaDeLinea`, `desgloseIvaDeVenta` (Task 3).
- Produces:
  - `EmitirInput.desgloseIva?: Array<{ alicuota: number; neto: number; iva: number }>` (antes objeto).
  - `DatosFiscales.ivaDesglose: Array<{ alicuota: number; neto: number; iva: number }> | null` — lo arma `datosFiscalesDesdeVoucher` desde `voucher.Iva` (Id → alícuota con el inverso de `ALICUOTA_ID`); null en Factura C.
  - `columnasFiscales` escribe `iva_desglose: fiscal.ivaDesglose`.
  - `export const ALICUOTA_DE_ID: Record<number, number>` en `voucher.ts`.

- [ ] **Step 1: Tests**
  - map-venta: cada ítem lleva `tasaDeLinea`; venta vieja → input idéntico al actual (salvo `desgloseIva` como array de un elemento); ADITIVO mezcla → el reparto del total por línea pondera `importe × (1 + t/100)`, así cada grupo bruto coincide con `base + iva` de su tasa; `desgloseIva` = `desgloseIvaDeVenta` cuando cierra con el total.
  - voucher: `desgloseIva` de dos tasas que cierra → `Iva = [{Id:5,…},{Id:4,…}]`, `ImpNeto/ImpIVA` = sumas; que no cierra (redondeo) → camino actual por líneas; Factura C con tasas → sin `Iva`, `ImpIVA 0`; grupo con base 0 → no entra en `Iva`.
  - `datosFiscalesDesdeVoucher` devuelve `ivaDesglose` con alícuotas 21 y 10,5.
- [ ] **Step 2:** `npx vitest run __tests__/lib/facturacion-map-venta.test.ts __tests__/lib/facturacion-arca-voucher.test.ts` → FAIL.
- [ ] **Step 3:** Implementar. Revisar los otros usos de `desgloseIva` y `columnasFiscales` (`grep -rn "desgloseIva\|columnasFiscales" lib app`) y actualizarlos.
- [ ] **Step 4:** → PASS; además `npx vitest run __tests__/api/facturacion-electronica-emitir.test.ts __tests__/api/facturacion-electronica-emitir-arca-numerada.test.ts` → PASS.
- [ ] **Step 5:** Commit `feat(facturacion): factura B con varias alícuotas`.

### Task 10: Anular una factura con varias tasas

**Files:**
- Modify: `lib/facturacion/arca/nota-credito-voucher.ts`, `lib/facturacion/arca/nota-credito-ruta.ts`
- Test: `__tests__/lib/facturacion-nota-credito-voucher.test.ts`, `__tests__/api/facturacion-electronica-anular.test.ts`

**Interfaces:**
- Consumes: `iva_desglose` (Task 1/9), `ALICUOTA_ID`.
- Produces: `FacturaOriginal.ivaDesglose: unknown` (de la columna `iva_desglose`; `COLUMNAS_NC` la selecciona, con el mismo manejo de 42703 que las otras columnas nuevas si existe).

- [ ] **Step 1: Tests** — B con `ivaDesglose` de dos tasas cuya suma coincide con la consulta → NC con `Iva` de dos entradas idénticas a las guardadas; suma que difiere en más de un centavo → error de negocio "No se emitió la nota de crédito" y nada enviado; sin `ivaDesglose` y detalle de una tasa → comportamiento actual; sin `ivaDesglose` y detalle de varias → error actual; desglose con una alícuota fuera de `ALICUOTA_ID` → error actual de alícuota no admitida.
- [ ] **Step 2:** `npx vitest run __tests__/lib/facturacion-nota-credito-voucher.test.ts __tests__/api/facturacion-electronica-anular.test.ts` → FAIL.
- [ ] **Step 3:** En `buildNotaCreditoVoucher`, si `original.tipo === "B"` y `ivaDesglose` es un array válido no vacío, usarlo (validación de sumas contra `importes`) en lugar de `resolverAlicuota`; si no, el camino actual.
- [ ] **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(facturacion): anular facturas con varias alícuotas`.

### Task 11: Cargar la tasa en el inventario

**Files:**
- Modify: `app/api/inventario/route.ts`, `app/api/inventario/[id]/route.ts`, `app/api/inventario/bulk/route.ts`, `app/api/configuracion/route.ts`, `components/inventario/inventario-form.tsx`, `components/inventario/inventario-bulk-bar.tsx`, `components/inventario/inventario-bulk-form.tsx`, `components/configuracion/configuracion-form.tsx`, `lib/manual-content.ts`, creación de variantes (`lib/variantes*` / `app/api/inventario/grupos`, donde se copian los campos del producto base)
- Test: `__tests__/api/inventario-iva.test.ts`, `__tests__/api/configuracion-iva-por-producto.test.ts`, test del formulario (`__tests__/components/inventario-form*.test.tsx`)

**Interfaces:**
- Produces:
  - Schemas de inventario: `ivaTasa: z.number().nullable().optional()` validado contra `getCountryConfig(pais).ivaOptions` (error 400 "Tasa de IVA no admitida").
  - Bulk: acción `"set_iva"` con `payload.ivaTasa: number | null`.
  - GET `/api/configuracion` suma `ivaPorProductoVisible: boolean` = `iva_regimen !== "EXENTO"` **o** hay fila en `facturacion_credenciales` con `tipoEmisionDeFila(row) === "B"`; y `ivaTasaNegocio: number` (la tasa efectiva del negocio).
  - Variantes nuevas copian `iva_tasa` del producto base.

- [ ] **Step 1: Tests** — POST/PUT aceptan 10,5 y null, rechazan 19 para AR; bulk `set_iva` actualiza solo ids de la org y acepta null; GET configuración: EXENTO + credenciales RI → `true`, EXENTO + monotributo → `false`, INCLUIDO → `true`; formulario: con `ivaPorProductoVisible` muestra el select con "Usa la del negocio (21%)" + opciones; sin él no lo muestra y un PUT no pisa el valor guardado.
- [ ] **Step 2:** `npx vitest run <los tres tests>` → FAIL.
- [ ] **Step 3:** Implementar. Copy de Configuración → IVA, bajo "Tasa de IVA (%)": "Es la tasa del negocio. Cada producto puede tener la suya desde Inventario." Actualizar la entrada de IVA en `lib/manual-content.ts` con lo mismo.
- [ ] **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(inventario): tasa de IVA por producto`.

### Task 12: Columna IVA en el Excel

**Files:**
- Modify: `lib/precios-import.ts`, `app/api/inventario/precios/preview/route.ts`, `app/api/inventario/precios/execute/route.ts`, `app/(dashboard)/inventario/importar-precios/page.tsx`, `app/api/inventario/bulk-create/route.ts`, `components/import/import-modal.tsx`
- Test: `lib/__tests__/precios-import.test.ts`, `__tests__/api/inventario-precios-stock-execute.test.ts`, `__tests__/api/inventario-bulk-create-deposito.test.ts`

**Interfaces:**
- Produces: `export function parseIvaTasa(raw: Cell, opciones: number[]): { ok: true; valor: number | null } | { ok: false }` — vacío → `null` (no cambia / la del negocio); `"10,5"`, `"10.5"`, `"10,5%"`, `10.5` → 10.5; fuera de `opciones` → `{ ok: false }`. `ColumnMapping.ivaTasa?: number`; `MappedRow.ivaTasa: number | null` y `ivaInvalido: boolean`.

- [ ] **Step 1: Tests** — `parseIvaTasa` con los formatos de arriba y con 19 → inválido; `mapRows` marca la fila inválida con mensaje "IVA no admitido"; execute con columna IVA actualiza `iva_tasa` solo en filas con valor; columna vacía no toca la tasa existente; bulk-create graba la tasa.
- [ ] **Step 2:** `npx vitest run lib/__tests__/precios-import.test.ts __tests__/api/inventario-precios-stock-execute.test.ts __tests__/api/inventario-bulk-create-deposito.test.ts` → FAIL.
- [ ] **Step 3:** Implementar; la columna se ofrece solo si `ivaPorProductoVisible`.
- [ ] **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(inventario): columna IVA en el Excel`.

### Task 13: Cierre

- [ ] **Step 1:** `npx vitest run` → todo verde (los flaky conocidos de upgrade-modal se reintentan).
- [ ] **Step 2:** `npx tsc --noEmit` (solo) y `npm run lint` → sin errores.
- [ ] **Step 3:** PR contra `main` con resumen, la migración 451 marcada "aplicar antes del deploy" (es aditiva: código viejo no la lee) y la prueba en prod a hacer tras el merge: org de prueba RI, producto 10,5 + producto 21 en una venta → ticket con dos filas → factura B en homologación/prod con dos `AlicIva` → anularla.
