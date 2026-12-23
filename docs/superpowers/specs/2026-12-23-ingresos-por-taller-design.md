# Contar como ingreso solo los servicios

Fecha: 2026-12-23 · Migración: 457

## Problema

Hay talleres que cobran al cliente el repuesto y la mano de obra juntos, pero
solo consideran ingreso propio la mano de obra. El resumen de ingresos les suma
todo. Además, lo que se gana con los repuestos quieren verlo en un número aparte.

## Qué se hace

1. Opción por organización, apagada por defecto, en Configuración (solo ADMIN):
   "Contar como ingreso solo los servicios".
2. Encendida, en Finanzas → Ingresos: número principal = servicios; ganancia en
   repuestos aparte, con los repuestos cobrados en chico;
   aviso de cuántos repuestos cobrados no tienen costo.
3. Para todos los rubros, en los repuestos de una orden: ganancia como
   porcentaje sobre el costo y precio de venta propio de esa orden, sin tocar el
   inventario.

Apagada, el resumen responde lo mismo que antes (test con la respuesta generada
por el código anterior).

## Datos (457)

- `organizations.ingresos_solo_servicios` boolean, default false.
- `items_cotizacion.clase` `SERVICIO` | `REPUESTO` | NULL. Sin backfill.

La migración va antes del código.

## Cómo se clasifica

`lib/reportes/clasificacion-ingresos.ts` (funciones puras).

Un renglón: la marca de la persona; si no hay, producto vinculado o tipo de
repuesto → repuesto; servicio vinculado → servicio; "Mano de obra…" → servicio.
El resto, servicio: lo que no figura como repuesto se cuenta como mano de obra
(decisión del 2026-12-23: la mayoría de las órdenes tiene solo el total escrito a
mano, y "sin clasificar" se llevaba el 70 % en promedio).

Una orden: presupuestos vigentes repartidos por renglón (descuento general e IVA
parejos) + servicios y repuestos que suman aparte. Los marcados "incluido en el
presupuesto" no suman, pero prestan su costo al renglón que les corresponde o
se descuentan de los renglones sin marcar. Si el monto de la orden supera a sus líneas, la
diferencia es mano de obra; si es menor, se achica en proporción.

Un cobro parcial se reparte en proporción, y se lleva la misma parte del costo.
El recargo de la tarjeta no aumenta el costo imputado.

Una venta: productos del inventario → repuestos (con el costo guardado al
vender); "Mano de obra" → servicio; renglones a mano → productos, porque en
el mostrador eso es lo que son (fundas, cables, vidrios). Una nota de
crédito resta según de qué estaba hecha su venta u orden.

Siempre: servicios + repuestos = total de ingresos.

Un repuesto sin costo cuenta como cobrado, no como ganancia.

## Qué no cambia, aunque la opción esté encendida

- Caja: entra todo lo cobrado.
- Costos de garantías: su porcentaje sigue contra el total facturado, porque el
  costo de una garantía incluye repuestos.
- Asistente con datos: tiene su propia cuenta de ventas; no usa esta.
- Finanzas → Resumen y Estado de resultados: ya restan el costo de los repuestos
  y miden ganancia, no ingreso.
- Métodos de pago y tipo de dispositivo: muestran todo lo cobrado; se aclara.
- El gráfico por mes no descuenta notas de crédito (igual que antes).

## Permisos

El costo y la ganancia son de ADMIN. Un VENDEDOR con acceso a ingresos ve
servicios y repuestos cobrados.

## Límites conocidos

- Un repuesto cobrado que nadie cargó en la orden se cuenta como mano de obra. Se
  aclara junto a la opción.
- Las plantillas de presupuesto no guardan la marca.
- Los cobros van con IVA incluido, como en el resumen de siempre, así que la
  ganancia en repuestos de esos cobros también.
