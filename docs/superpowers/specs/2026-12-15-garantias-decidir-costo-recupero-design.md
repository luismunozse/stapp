# Garantías: decidir con fundamento, costo y recupero

_Fecha: 2026-12-15. Sigue a `docs/garantias-flujo-2026-11-11.md` (fases 0–3, mergeadas)._

## Intención

Hoy un reclamo de garantía es un registro: se anota, el ADMIN lo acepta o lo rechaza y, si lo acepta, nace un re-ingreso. Queremos que pase a ser **una cuenta de plata con fundamento**:

- el ADMIN decide con la evidencia delante y el sistema le avisa cuando el reclamo cae fuera de lo cubierto;
- un reclamo de venta se resuelve como se resuelve en la vida real (cambio o reintegro, no solo reparación);
- el dueño ve **cuánto le costaron las garantías** en el mes, sobre qué porcentaje de lo facturado, por qué vuelven y **cuánto recuperó** de sus proveedores.

## Objetivos (los 7 puntos acordados)

1. **Alcance estructurado y exclusiones** en la garantía.
2. **Evidencia al decidir**: fotos de recepción, diagrama de daños y checklist de la orden original junto al reclamo; fotos propias del reclamo.
3. **Causa del reclamo**, categorizada.
4. **Más formas de resolver un reclamo de venta**: re-ingreso, cambio por otro igual o reintegro.
5. **Costo de las garantías**: reporte mensual con costo, % sobre facturado y desgloses.
6. **Reclamo al proveedor (RMA)**: registrar si el proveedor reemplazó o acreditó, y cuánto.
7. **Búsqueda por IMEI o número de serie** en `/garantias`.

## No-objetivos

- El RMA **no mueve stock ni cuentas corrientes de proveedor**: registra el resultado y el monto recuperado (decisión: "solo el resultado"). Un repuesto de reemplazo que llega se carga por el ingreso de stock normal.
- El aviso "esto no lo cubre" **no bloquea**: el ADMIN decide igual.
- No hay QR al celular para las fotos del reclamo (sí subida desde PC o cámara del dispositivo).
- No se tocan las garantías de proveedor por serie como concepto (siguen en inventario). Ojo: `inventario_series` **no** tiene `proveedor_id`; el proveedor sale del lote (`inventario_lotes.proveedor_id`) o del producto (`inventario.proveedor_id`).
- No cambia quién registra (cualquier rol) ni quién decide (ADMIN).

## Anti-objetivos

- Que un cambio por garantía aparezca como una **venta** en reportes de ventas o caja.
- Que un reclamo se cierre perdiendo su vínculo con la orden o venta original.
- Que el reporte de costos mezcle monedas sin convertir.

## Restricciones

- Next.js de este repo tiene cambios: leer `node_modules/next/dist/docs/` antes de tocar rutas.
- Migraciones numeradas: la 443 la toma multimoneda S6 (rama aparte, sin mergear). Esta serie arranca en **444**. Idempotentes, con `verify/NNN_probes.sql` y `rollback/`. Sin grants a anon/authenticated (todo por service_role), igual que 400–402.
- `v_garantias` se recrea `WITH (security_invoker = true)` y se repite el REVOKE/GRANT (ver 400/401).
- Toda ruta nueva bajo `app/api/ordenes/[id]` va al test sweep de subrutas.
- Copy en voseo, "garantía" con tilde, regla lint `stapp/palabras-prohibidas`, piso de 12px, `ConfirmDialog`/`ResponsiveDialog`, `StatusPill`, tokens con modo oscuro.
- Multitenant por subdominios: se prueba en prod tras CI verde + merge, no en la preview.
- PC de 14 GB: no paralelizar `tsc`; `NODE_OPTIONS=--max-old-space-size=4096`.

## Enfoques considerados

- **Tres PRs por tandas (elegido).** A = puntos 1, 2, 3 y 7 (decidir bien); B = punto 4 (resolver ventas); C = puntos 5 y 6 (costo y recupero). Cada tanda es usable sola, el diff es revisable y C se apoya en la causa que agrega A.
- **Un PR grande con los 7.** Menos coordinación, pero un diff enorme sobre reclamos, ventas, inventario y reportes, con más riesgo de choque con multimoneda S6.
- **Un PR por punto.** Siete PRs apilados sobre las mismas tablas y la misma vista: mucho rebase y PRs apilados (que se cierran si se borra la base).

## Diseño

### Tanda A — decidir bien (puntos 1, 2, 3, 7) · migración 444

**Modelo**
- `garantias.alcance` TEXT, CHECK `REPUESTO | MANO_OBRA | AMBOS`, nullable (= "sin especificar"). La entrega lo toma de `ordenes_servicio.garantia_presupuesto_alcance` y, si no hay, de lo que se elija en el diálogo de entrega. `NINGUNA` sigue significando "no se crea garantía" (días 0), como hoy.
- `garantias.exclusiones` y `garantias_venta.exclusiones` TEXT[] con códigos de un catálogo fijo en código: `GOLPE`, `HUMEDAD`, `APERTURA_TERCEROS`, `MAL_USO_ELECTRICO` (sobretensión / cargador no original). Las condiciones libres siguen en `notas`.
- `organizations.garantia_exclusiones_default` TEXT[] (configuración de garantías): las que vienen tildadas por defecto.
  - Reparación: el diálogo de entrega muestra las exclusiones tildadas según el default y se pueden destildar.
  - Venta: un trigger BEFORE INSERT en `garantias_venta` copia el default de la org si `exclusiones` viene NULL. Así no se toca `crear_venta_atomica` y queda congelado lo que regía al vender.
- Backfill: `garantias.alcance` desde la orden cuando la columna de presupuesto lo tiene; las demás quedan NULL. Exclusiones viejas quedan vacías (no se inventan).
- `reclamos_garantia.causa` TEXT, CHECK `MISMA_FALLA | FALLA_REPUESTO | FALLA_NUEVA | MAL_USO | OTRA`, nullable para los reclamos viejos; obligatoria al registrar uno nuevo (validación en la API). El ADMIN la puede corregir al decidir.
- `reclamos_garantia_fotos` (id, reclamo_id FK CASCADE, organization_id por trigger, path, created_by, created_at). Mismo bucket y mismo helper de subida que `fotos_orden`, con prefijo propio. Máximo 6 fotos por reclamo.
- `v_garantias` suma `alcance`, `exclusiones` y una columna `serie` de búsqueda: en reparación, el IMEI / número de serie de la orden; en venta, el `numero_serie` de la `inventario_series` vendida en esa línea (si hay varias, concatenadas).

**Reglas del aviso "esto no lo cubre"** (función pura en `lib/garantias/`, con tests):
- causa `MAL_USO` → "La causa indicada es mal uso".
- causa `FALLA_NUEVA` → "Es una falla nueva, distinta de la reparada".
- causa `FALLA_REPUESTO` y alcance `MANO_OBRA` → "La garantía cubre solo mano de obra".
- causa `MISMA_FALLA` y alcance `REPUESTO` → aviso suave: "La garantía cubre solo el repuesto".
- Si la garantía tiene exclusiones, se listan siempre en el diálogo (no son aviso automático: el sistema no sabe si hubo golpe; la evidencia lo muestra).
El aviso no bloquea ni pide motivo extra.

**Pantallas**
- **Alta manual de garantía** (`POST /api/garantias` y su formulario): mismos campos de alcance y exclusiones que la entrega.
- **Diálogo de entrega**: selector de alcance (precargado del presupuesto) y casilleros de exclusiones.
- **Configuración de garantías**: casilleros de exclusiones por defecto.
- **Comprobante de entrega y certificado de venta (PDF)**: imprimen alcance y exclusiones con texto para el cliente.
- **Registrar reclamo**: causa (obligatoria, con texto de ayuda por opción) y fotos opcionales.
- **Decidir reclamo** (ADMIN): pasa a un diálogo ancho / hoja lateral con dos columnas: a la izquierda el reclamo (descripción, causa editable, fotos del reclamo, alcance, exclusiones, avisos); a la derecha la evidencia de la orden original en pestañas: *Fotos de recepción*, *Daños* (el diagrama de daños de recepción, solo lectura) y *Checklist*. En reclamos de venta la columna derecha muestra los datos de la venta (fecha, producto, serie) y las fotos del reclamo.
- **`/garantias`**: el buscador también encuentra por IMEI / número de serie; el placeholder lo dice.

### Tanda B — resolver ventas (punto 4) · migración 445

- `reclamos_garantia.tipo_resolucion` TEXT, CHECK `REINGRESO | CAMBIO | REINTEGRO`. Los aceptados viejos se backfillean `REINGRESO`. Los de reparación siempre son `REINGRESO`.
- Al aceptar un reclamo de **venta**, el ADMIN elige:
  - **Re-ingreso a reparación**: lo de hoy.
  - **Cambio por otro igual**: se elige la unidad de reemplazo (serie, si el producto la trackea). Sale del stock con un movimiento tipo "Cambio por garantía" (no es venta, no pasa por caja). La unidad fallada queda en estado `DEVUELTO` / fallada, fuera del stock disponible. La garantía de la línea **sigue con el mismo vencimiento** y pasa a apuntar a la serie nueva. El reclamo pasa a `RESUELTO` en el acto.
  - **Qué unidad falló** (350 líneas en prod tienen cantidad > 1): al registrar un reclamo de venta se indica la unidad. Si el producto trackea series, se elige la serie (obligatorio); si no, cantidad 1 por defecto, editable. Cambio y reintegro operan sobre esa unidad o cantidad, no sobre la línea entera.
- **Reintegro**: reusa `registrar_devolucion_atomica` sobre esa línea sin reponer stock (la unidad está fallada), con el mismo selector de reembolso que la devolución de ventas (efectivo / cuenta corriente / el medio que ya ofrece). El reclamo pasa a `RESUELTO` en el acto, con el `devolucion_id` guardado. **Cuidado:** la devolución solo anula garantías en estado `ACTIVA` (330:395-401) y con reclamo abierto la garantía está `RECLAMADA`; además el trigger de la 401 (313-314) la vuelve a `ACTIVA` al cerrar el reclamo. El reintegro tiene que dejar la garantía `ANULADA` explícitamente cuando la línea queda 100% devuelta (ajustando el trigger de la 401 para que no pise `ANULADA`), y no anularla si quedan unidades sin devolver. La devolución marca como `DEVUELTO` series por `fecha_venta DESC` (330:360-371): para el reintegro hay que pasarle la serie exacta.
- El seguimiento público y los mensajes al cliente dicen la resolución con copy para el cliente.

### Tanda C — costo y recupero (puntos 5, 6) · migración 446

**Costo de cada reclamo** (calculado, no guardado):
- `REINGRESO`: costo de repuestos de la orden de re-ingreso (costo unitario × cantidad) + mano de obra (ver abajo) **menos lo que se le cobró al cliente en el re-ingreso** (en prod, 60 de 136 re-ingresos tienen cobro). Lo cobrado en un re-ingreso sí cuenta en lo facturado del mes, como cualquier ingreso; el neto evita contarlo dos veces. Un neto negativo se muestra como 0 de costo.
- **Mano de obra** (decisión del dueño): si la orden de re-ingreso tiene horas cargadas, se usa su `costo_mano_obra` (horas × costo hora, 204). Si no, se **estima con lo que se cobró de mano de obra en la orden original** (suma de sus líneas de servicio, sin repuestos), porque se rehace ese trabajo. La cifra estimada sale marcada como "estimada" en el reclamo y en los totales ("incluye $X estimado"). Motivo: en prod solo 4 de 5344 órdenes entregadas en 90 días tienen horas cargadas.
- `REINGRESO` de una garantía de venta (no tiene orden original): mano de obra solo por horas, si las hay.
- `CAMBIO`: costo de la unidad entregada (costo del lote/serie, o `precio_compra` del producto si no hay).
- `REINTEGRO`: monto reintegrado.
- Todo en la moneda base de la org. Si multimoneda S6 ya está en main al hacer C, se usan los montos convertidos que S6 guarde; si no, la tanda C espera a S6 o documenta el supuesto.

**RMA** — tabla `reclamos_proveedor`:
- id, organization_id (trigger), reclamo_id FK, proveedor_id FK, inventario_id / serie_id opcionales, estado `PENDIENTE | ENVIADO | REEMPLAZADO | ACREDITADO | RECHAZADO`, monto_recuperado (≥ 0), fecha_envio, fecha_respuesta, notas, created_by, timestamps.
- Uno por repuesto/producto reclamado; un reclamo puede tener varios.
- Qué se reclama: en reparación, se elige entre los repuestos de la **orden original** (la pieza que falló suele ser la que se puso ahí) o se carga a mano; en venta, el producto de la línea.
- Proveedor sugerido: el del lote si se conoce (venta con serie → lote), si no el del producto; editable. Los repuestos de orden (`repuestos_orden`) no guardan lote ni serie, así que en reparación es siempre el del producto.
- `REEMPLAZADO` sugiere como monto el costo del repuesto (editable). `RECHAZADO` deja monto 0.
- Se carga desde el detalle del reclamo (bloque "Reclamo al proveedor") una vez aceptado el reclamo.

**Pantalla "Costos"** — pestaña nueva en `/garantias`, solo ADMIN:
- Selector de mes (mismo componente de período que Ventas).
- Arriba: costo bruto, recuperado de proveedores, **costo neto**, y **% sobre lo facturado** en el mes (facturado = el mismo total de ingresos que usa el resumen de ingresos).
- Desgloses: por técnico de la orden original, por causa, por proveedor (reclamado / recuperado / pendiente) y por tipo de resolución.
- Lista de reclamos del mes con su costo, con link al reclamo.
- RMA pendientes de respuesta con antigüedad.

## Decidido por el dueño

- Hacer los 7 puntos, en tres PRs A → B → C.
- RMA registra solo el resultado y el monto, sin mover stock ni cuentas de proveedor.
- Mano de obra en el costo: horas si están cargadas; si no, estimada con la mano de obra cobrada en la orden original y marcada como estimada.

## Calls míos (el dueño puede cambiarlos)

- Catálogo de exclusiones: golpe, humedad, apertura por terceros, mal uso eléctrico.
- Exclusiones de venta congeladas por trigger al crear la garantía.
- Causa obligatoria en reclamos nuevos; corregible por el ADMIN.
- Cambio por garantía: la garantía sigue con el vencimiento original.
- Reintegro sin reponer stock.
- Pestaña "Costos" solo para ADMIN.
- Reclamo de venta: se indica la unidad (serie obligatoria si trackea series).
- RMA de reparación: sobre los repuestos de la orden original.
- Lo cobrado en un re-ingreso descuenta del costo del reclamo.
- Nota: en prod hay 0 reclamos de venta hasta hoy (74 de reparación). La tanda B queda en el plan, pero es la de menor uso inmediato.
- Máximo 6 fotos por reclamo.

## Queda para quien construya

- Nombres exactos de columnas/endpoints, forma del panel de evidencia en mobile, textos de ayuda de cada causa, cómo se ordenan los desgloses.
