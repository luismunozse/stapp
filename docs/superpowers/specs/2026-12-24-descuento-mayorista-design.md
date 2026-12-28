# Descuento de cliente mayorista

Fecha: 2026-12-24 · Sin migración (los campos existen desde la 294)

## Problema

La ficha del cliente permite marcarlo como mayorista y cargarle un descuento en
porcentaje, pero ese número no se usaba en ningún lado: había que acordarse de
aplicarlo a mano en cada venta, presupuesto y orden.

## Enfoques

1. **Completar el descuento que ya existe** (elegido). El porcentaje del cliente
   llena el campo de descuento o el precio de la línea, a la vista y editable.
   No agrega un segundo cálculo de totales.
2. **Un segundo precio por producto** (lista mayorista). Más preciso por
   producto, pero obliga a cargar y mantener dos precios en todo el inventario.

## Qué se hace

- **Punto de venta y presupuesto nuevo:** al elegir el cliente se completa el
  descuento global. Se va o se reemplaza al cambiar de cliente. Un cupón o un
  descuento cargado a mano no se tocan. Un pedido del catálogo conserva el total
  acordado.
- **Orden, servicios y repuestos del catálogo:** entran con el precio rebajado.
  En los repuestos lo aplica el servidor, porque solo un administrador puede
  mandar otro precio; el que manda el administrador gana.
- **Orden nueva, presupuesto escrito a mano:** no cambia solo. Se ofrece el
  precio con descuento y el botón "Usar".
- **Lo ya creado no cambia.** Vale para todos los talleres desde el primer día.

## Para no descontar dos veces

- Un presupuesto armado con los repuestos de la orden no lleva el descuento
  global: esos repuestos ya entraron rebajados.
- El monto al que se le aplicó "Usar" no se vuelve a ofrecer, tampoco al
  restaurar un borrador.
- El descuento de un lote de equipos es aparte y lo decide la persona; la ayuda
  avisa que se suma.

## Fuera de alcance

- Reparaciones express y recepción de varios equipos: el precio se escribe a mano
  o no se pide.
- Segundo precio por producto y descuentos por categoría.

Las reglas están en `lib/precios.ts` (`descuentoAlCambiarCliente`).
