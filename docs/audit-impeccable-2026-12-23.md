# STApp — Revisión completa con impeccable

_Fecha: 2026-12-23 · Código: `origin/main` en `3104e217` · Herramienta: impeccable 4.13.20 (`audit` + `critique`) · Solo lectura: no se cambió código ni datos._

## Cómo se hizo

- **Diseño y flujos:** 4 revisores independientes leyeron el código por área (reparación, dinero y stock, marco y configuración, páginas públicas). Ninguno vio los resultados del detector.
- **Detector:** 750 archivos `.tsx` de `app` y `components`, y 8 páginas públicas en producción, a 1280 px y 390 px.
- **Pantallas reales:** GuruTech en producción. Contraste y accesibilidad en 30 pantallas en claro y 12 en oscuro; 8 pantallas a 360 px.
- **Verificación:** los hallazgos con ✔ los comprobé después en el código o en pantalla. Los que no lo llevan vienen de un solo revisor, con archivo y línea, y hay que confirmarlos antes de tocar.

**Lo que no se cubrió:** celular físico, lector de código de barras físico, TalkBack, velocidad en conexión lenta, agenda en pantalla (GuruTech la tiene apagada), PDFs a fondo. Superadmin se miró por arriba.

## Resultado

| Área (heurísticas de Nielsen) | Puntaje |
|---|---|
| Ciclo de reparación | 23/40 |
| Dinero y stock | 23/40 |
| Marco, primer uso y configuración | 23/40 |
| Páginas que ve el cliente del taller | 21/40 |
| Marketing | 22/36 |

| Auditoría técnica | Puntaje | Dato |
|---|---|---|
| Accesibilidad | 2/4 | Botones rojos y verdes no llegan a AA; tablas que no se ordenan con teclado |
| Rendimiento | 3/4 | Órdenes: primer dibujo en 1 s, 2,5 MB de JS sin comprimir, 19 llamadas a la API. Muestra chica, en PC |
| Temas | 2/4 | Modo oscuro bien en el panel, roto en el catálogo público; 2.686 colores crudos |
| Celular | 3/4 | Sin desborde horizontal; tarjetas y barra inferior bien. La barra de la orden se corta a 360 px |
| Integridad | 3/4 | El detector dio 7 avisos en 750 archivos, ninguno grave |
| **Total** | **13/20** | Aceptable, con trabajo importante pendiente |

**Lectura general.** El problema ya no es el aspecto. El producto es específico del rubro y el sistema de diseño mejoró mucho desde noviembre. Lo que baja la nota es la **confianza**: pantallas que muestran un dato equivocado, dicen "no hay nada" cuando falló la red, o confirman algo que no pasó.

### Comparación con noviembre

| Métrica | 11-11 | Hoy |
|---|---|---|
| Textos de menos de 12 px | 508 | 5 (impresión térmica) |
| Archivos con spinner propio (`Loader2`) | 210 | 0 |
| Colores crudos (aprox.) | 2.900 | 2.686 |
| `Dialog` / `ResponsiveDialog` (archivos) | 89 / 10 | 100 / 20 |
| Componentes de más de 1.000 líneas | 12 | 14 |

---

## Tanda 1 — Plata y datos mal registrados

1. ✔ **El lector de código de barras no agrega productos en el POS (P1).** El buscador toma el foco solo; el Enter del lector llega antes que los resultados y se pierde. Además la búsqueda no mira el código de barras, solo nombre y código interno. Probado en vivo: `REP076` + Enter, carrito vacío. → `components/pos/pos-product-search.tsx:399-404`, `use-barcode-scanner.ts:20-28`, `app/api/inventario/search/route.ts:180,242`. **Arreglo:** con Enter, resolver por `/api/inventario/barcode` y limpiar el campo.
2. ✔ **"15.000" se guarda como 15 en varios formularios (P1).** Los campos `type="number"` y algunos `parseFloat` leen el punto como decimal, sin error. Confirmado en Chrome y en el anticipo y descuento del presupuesto (`cotizacion-form.tsx:223,602`). También: carga en lista de inventario (`inventario-bulk-form.tsx:483-485`), editar venta (`venta-edit-form.tsx:532,590`), compras, servicios, ajuste de proveedor, catálogo, series, lotes, costos de la orden (`orden-costos-card.tsx:125-170`), entrega y depósito a cuenta corriente. **Arreglo:** `MoneyInput`, que ya existe, y una regla de lint.
3. ✔ **El WhatsApp de la orden le dice al cliente otro saldo (P1).** Resta la seña dos veces y suma el descuento. Total $100.000 con seña de $30.000: la ficha dice $70.000 y el mensaje $40.000. → `orden-detail.tsx:855-857`. **Arreglo:** usar el `saldoPendiente` ya calculado en `:734`.
4. ✔ **Configuración puede pisar los datos del negocio (P1).** Si falla la lectura no avisa: quedan valores por defecto y "Guardar" habilitado. Guardar borra teléfono, CUIT, términos y nombre. → `configuracion-form.tsx:380-436,521-538`.
5. ✔ **La devolución arranca en "Sin reembolso" (P1).** Muestra "Total a reembolsar" en grande, pero si no se toca el selector la plata no sale de la caja y el cierre da faltante. → `devolucion-form.tsx:92,436`.
6. ✔ **El presupuesto descarta ítems sin avisar (P1).** Los que no tienen precio, cantidad o descripción se eliminan al guardar. → `cotizacion-form.tsx:513-516`.
7. ✔ **La orden puede salir a nombre de otro cliente (P1).** Si se elige a Juan y después se escribe otro nombre, sigue elegido Juan. → `cliente-selector.tsx:92-97`.
8. ✔ **La lista de órdenes muestra montos que no cierran (P1).** `CEL082`: "Presupuesto $35.000" y "Debe $60.000". La columna usa el presupuesto original y la deuda el precio final, que no aparece. → `ordenes-list.tsx:650-660`. **Arreglo:** mostrar el precio final cuando existe.
9. ✔ **"Factura" en el POS emite en ARCA con un toque (P1).** Está al lado de "Imprimir" y solo se revierte con nota de crédito. La ficha de la venta sí confirma. → `pos-venta-exito.tsx:348-358`.
10. ✔ **Finanzas compara mal (P1).** El mes en curso se compara contra un mes completo, así que a mitad de mes tiende a mostrar una caída falsa. Los gastos que suben salen con flecha para abajo, las bajas con doble signo ("↓ -35%") y el PDF siempre en pesos. El aviso habla de "la migración 090". → `estado-resultados.tsx:64-76,109-114,290,395`, `stat-card.tsx:112`.
11. ✔ **El carrito del POS se pierde (P1).** "Salir" y "Abrir caja" lo borran sin preguntar; con el cobro abierto, F5 recarga la página. → `pos-terminal.tsx:1007,1227`.

## Tanda 2 — Lo que ve el cliente del taller

1. ✔ **El formulario de contacto no manda nada (P0).** Espera 1,5 s y dice "¡Mensaje enviado exitosamente!". Se pierde cada consulta de `/empresa/contacto`, adonde también manda `/ayuda`. → `app/empresa/contacto/page.tsx:40-58`.
2. ✔ **El catálogo público se rompe con el celular en modo oscuro (P0).** La barra de búsqueda queda negra y sus textos no se leen; por código, también el carrito y la ficha. → `app/globals.css:605-612`. **Arreglo:** redefinir los colores base dentro de `.catalogo-storefront`.
3. ✔ **Aprobar un presupuesto sin firmar da error (P1).** El botón está habilitado, pero se manda `firma: null` y la API lo rechaza. Aplica a órdenes con presupuesto directo. → `budget-approval.tsx:96-104`, `approve-budget/route.ts:9-11`.
4. ✔ **El correo del presupuesto (P1).** No nombra al taller, no trae enlace para aprobar y, si no hay orden, dice "Orden #undefined". Pide responder el correo y no define a quién llega la respuesta. → `lib/email.ts:603,638`, `cotizaciones/[id]/enviar/route.ts:151-161`.
5. ✔ **Queda "Presupuesto rechazado" aunque después aceptó otro (P1).** → `seguimiento-content.tsx:401-403`.
6. ✔ **El presupuesto en dólares se ve en pesos en el seguimiento (P1).** La API no manda la moneda. → `app/api/public/ordenes/[token]/route.ts:184-220`.
7. ✔ **La web no muestra si el repuesto es original o alternativo (P1).** La API no pide el dato; el PDF sí lo muestra. → `app/api/public/cotizaciones/[token]/route.ts:67-70`.
8. **Dirección equivocada con varias sucursales (P1).** El seguimiento muestra siempre la de la organización. ✔ El WhatsApp se arma sin código de país. → `seguimiento-content.tsx:414-419`.
9. **El seguimiento no contesta rápido (P1).** Qué tengo que hacer, cuánto debo y si está listo quedan debajo del progreso, el historial y el diagnóstico.
10. **Tabla de ítems de 5 columnas en el celular (P1).** El precio no entra. → `cotizacion-publica.tsx:559-609`.
11. ✔ **Páginas de empresa y legales (P2).** "Ver posiciones abiertas" y "Aplicar" no hacen nada, y "Última actualización" es siempre la fecha de hoy.
12. ✔ **Pantalla de kiosco (P2).** Ordena de la más nueva a la más vieja, 16 por página: las listas para retirar pueden no verse.
13. **Casos de uso (P1, decisión del dueño).** Prometen funciones que no se encontraron: presupuestos con varias opciones, estado "esperando importación", mediciones eléctricas con histórico. → `lib/use-cases-data.ts`.
14. **Precio (P2, decisión del dueño).** La portada dice "Desde $X/mes", que es el plan anual dividido 12, sin aclararlo.

## Tanda 3 — Errores que se leen como "no hay nada"

1. ✔ **32 archivos del panel leen la API sin mirar si falló (P1).** Con un error, Presupuestos dice "Todavía no hay presupuestos", la cuenta corriente $0 e Inventario "Agregá tu primer producto". Estado de resultados puede tirar la pantalla. **Arreglo:** `leerApi` + `ErrorDeCarga`, que ya se usan en ventas y garantías, y una regla de lint.
2. ✔ **Un error pasajero saca a la persona de la orden (P1).** El refresco de cada 15 s vuelve a la lista ante cualquier respuesta con error, y se pierde lo escrito. → `orden-detail.tsx:332-335`.
3. ✔ **El límite del plan Free no se explica (P1).** Al final del alta aparece "Activar plan Profesional" sin decir que se llegó al tope ni que la orden no se creó. → `orden-form.tsx:1374-1378`.
4. ✔ **"Limpiar datos de ejemplo" no borra nada (P1).** Si el negocio tiene fila de progreso, responde que los eliminó. Quedan clientes, productos y órdenes `[demo]` mezclados con los reales. → `seed-demo-data/route.ts:216-229`, `sample-data.ts:202-246`.
5. ✔ **Exportar ignora los filtros rápidos (P2).** Con "Pendientes de cobro" activo, el Excel trae todo. → `ordenes-list.tsx:794-838`.
6. **La selección masiva incluye filas que ya no se ven (P2).** Órdenes e inventario: se puede eliminar o cambiar de estado algo fuera de pantalla.
7. ✔ **Turnos a la misma hora se tapan (P1).** En Día y Semana, dos turnos de técnicos distintos se dibujan uno encima del otro. → `turno-block.tsx:40-45`. Falta verlo en pantalla.
8. ✔ **El diálogo para cancelar una orden tiene dos botones "Cancelar" (P1).** → `orden-detail.tsx:417-429`.
9. **"Ticket impreso" en verde aunque falló la impresora (P2).** → `pos-venta-exito.tsx:314-320`.
10. **Cerrar formularios pierde trabajo sin preguntar (P1).** Presupuesto, entrega (firmas) y configuración.
11. **El error del registro queda fuera de vista en el celular (P1).** → `registro/page.tsx:338-342`.

## Tanda 4 — Accesibilidad que se arregla una vez para todos

1. ✔ **Colores base (P1, AA 4,5:1).** Texto blanco sobre rojo 3,59; sobre verde 3,35 en claro y 2,32 en oscuro; sobre celeste 2,85. Foco en oscuro 2,77 a 2,98 (pide 3). Son 75 usos de botones o etiquetas rojos y verdes. **Arreglo:** cuatro valores en `app/globals.css`.
2. ✔ **Importes en verde y naranja claros (P1).** Entre 2,86 y 4,2 en Comprobantes, Finanzas, Inventario, Análisis ABC y Presupuestos. **Arreglo:** los tokens `*-text`, que ya cumplen.
3. ✔ **Tablas (P1).** Ordenar es un clic en el encabezado, sin botón ni anuncio; las casillas no tienen nombre. → `data-table.tsx:250-276`.
4. ✔ **Buscadores y selectores sin etiqueta (P2).** En 15 de las pantallas medidas dependen del texto de ayuda.
5. **Menú (P1).** Contraído quedan enlaces sin nombre; cerrado en el celular, sus enlaces ocultos siguen recibiendo foco. → `navbar.tsx:293-359,508-544`.
6. **Ventanas armadas a mano (P1).** Alta de orden, carga en lista, importar, apartar venta y carrito del catálogo: sin rol de diálogo ni foco atrapado.
7. **Botones que solo aparecen con el mouse (P2).** Quitar foto y descartar aviso, invisibles en el celular.
8. ✔ **Aviso de prueba (P1).** Con 4 a 7 días, el botón es blanco sobre amarillo. → `trial-banner.tsx:73-85`.

## Tanda 5 — Simplificar

1. ✔ **Barra de la orden cortada a 360 px (P2).** "Cobrar $ 60.000,00" se sale 22 px por la izquierda. A 390 px entra.
2. ✔ **Encabezado del celular (P2).** Cinco íconos dejan el título en "Pre…" o "Inv…". A 390 px "Presupuestos" tampoco entra.
3. ✔ **Detalle de orden (P2).** Nueve controles del mismo peso, seis de impresión. **Arreglo:** WhatsApp, un menú "Imprimir" y "⋯".
4. ✔ **Presupuestos (P2).** Hasta 12 acciones por tarjeta, repetidas en toda la lista.
5. ✔ **Inventario (P2).** Seis indicadores, cuatro filtros y once controles; "Nuevo ítem", la acción principal, queda al final en otra línea.
6. **Configuración (P2).** 8 pestañas y 14 tarjetas sin buscador; Ctrl+K no encuentra "logo" ni "impresora".
7. ✔ **El tour arranca encima del asistente de primer uso (P1).** Se monta también en `/onboarding`. → `guided-tour.tsx`, `app/(dashboard)/layout.tsx`. Falta verlo en pantalla.
8. ✔ **Dos avisos de prueba a la vez (P2).** También los ven técnicos y vendedores, que no pueden suscribir.
9. ✔ **Inicio (P2).** Los cobros pendientes aparecen dos veces y hay cuatro botones de colores distintos.
10. ✔ **Textos (P3).** "ordenes" sin tilde en Inicio (`action-strip.tsx:47,58`), "Items" en Inventario, "Active «Pago parcial»", "Vendedors", "Tap to edit quantity".

## Lo que está bien y conviene copiar

- `lib/ordenes/accion-principal.ts`: una sola acción principal por estado y rol.
- `components/garantias/garantias-list.tsx`: vacíos, errores y filtros en la URL. Es el modelo para el resto de las listas.
- `ajuste-precios-inventario-dialog.tsx`: vista previa, redondeo y aviso de productos bajo costo.
- `components/configuracion/roles-permisos.tsx`: explica qué hace cada rol y revierte si falla.
- La práctica del onboarding con una orden real.
- El detector casi no encontró recetas genéricas de "hecho con IA" en el panel.
