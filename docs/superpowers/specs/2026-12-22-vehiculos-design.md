# Vehículos: ficha propia para talleres mecánicos

## Por qué

Hoy el vehículo no existe como dato: su patente se vuelve a tipear en cada
orden, turno y presupuesto. El taller quiere cargar sus vehículos una vez,
asociarlos a un cliente y ver qué se le hizo a cada uno.

## Qué se ve

- Sección **Vehículos** en el menú, debajo de Clientes. Solo rubro automotor.
- Alta y edición: patente (obligatoria y única en el taller), tipo, marca,
  modelo, año, kilometraje, combustible, chasis, notas y cliente (opcional).
- Ficha con los datos, el dueño y el historial de órdenes.
- En la ficha del cliente, sus vehículos.
- En orden, turno y presupuesto: elegir un vehículo completa sus datos y el
  cliente. Una patente nueva crea el vehículo al guardar la orden.
- Los vehículos de órdenes anteriores aparecen cargados desde el primer día.

## Enfoques

1. **Trigger en `ordenes_servicio` (elegido).** La patente entra por orden,
   recepción múltiple, reparación express, edición y conversión de presupuesto.
   Un solo lugar los cubre a todos, y a los que vengan.
2. Llamar a un helper desde cada ruta: cinco lugares para olvidarse de uno.
3. Agrupar las órdenes por patente al leer, sin tabla: no permite cargar un
   vehículo sin orden, y corregir la patente parte el historial.

## Reglas

- La patente se compara sin espacios, guiones ni mayúsculas (`AB 123-CD` =
  `ab123cd`). Vale de 5 a 10 caracteres con al menos un número: "s/n" o
  "no tiene" no crean vehículos.
- La orden completa los datos vacíos del vehículo y nunca pisa los cargados.
  El kilometraje solo sube.
- El dueño no cambia solo: si la orden es de otro cliente, el vehículo conserva
  el suyo. Se cambia en la ficha. Las órdenes viejas conservan su cliente.
- Si el vínculo falla, la orden se guarda igual.
- Las órdenes de práctica no crean vehículos.
- Borrar un vehículo no borra órdenes. Borrar un cliente deja el vehículo sin dueño.
- El historial respeta el alcance de órdenes del usuario (sucursal, técnico).
- El teléfono del dueño respeta el permiso de teléfonos.

## Fuera de alcance

Motos y bicicletas (el identificador puede ser motor o cuadro), importar por
Excel, varios dueños por vehículo y avisos de service por kilometraje.

## Partes

1. Migración 454: tabla, vínculo, trigger y carga inicial.
2. `lib/vehiculos` y API (`/api/vehiculos`, `/api/vehiculos/[id]`).
3. Sección, ficha y vehículos en la ficha del cliente.
4. Selector en orden, turno y presupuesto.
