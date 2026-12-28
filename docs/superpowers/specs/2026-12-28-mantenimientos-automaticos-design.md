# Mantenimientos que generan la orden solos

Aprobado por el usuario el 2026-12-28 en la conversación.

## Para qué

Un taller que atiende mantenimientos mensuales carga una vez el cliente, el servicio y el día, y la
orden aparece ese día. Objetivo: que no se pase ningún mantenimiento y que nadie tenga que rehacer la
misma orden cada mes.

## Qué ve el taller

Sección **Mantenimientos** en la ficha del cliente, solo para ADMIN:

    Mantenimientos                     [+ Agregar]
    Servicio de Mantenimiento Mensual Empresas
    PCs de la oficina · $ 40.000 · día 5 de cada mes
    Próxima orden: 05/01/2027   [Pausar] [Editar]

- Se elige: servicio de la lista (y modelo, si tiene precios por modelo), tipo de equipo, descripción,
  día del mes, cada 1/2/3/6/12 meses, precio vigente o fijo, técnico (opcional).
- Si el mes no tiene ese día, usa el último. El mes siguiente vuelve al día elegido.

## Reglas aprobadas

- La orden nace en **Recibido**, con el servicio cargado. Se cobra **cuando se hace el trabajo**: no es
  un abono fijo y un mes sin visita no deja deuda.
- El aviso va **al taller**, no al cliente.
- Si la orden anterior sigue sin terminar, crea la nueva igual y lo aclara en el aviso.
- Sin cupo en el plan, no la crea y avisa.
- Una orden por mantenimiento, no una por máquina.

## Decisiones de detalle (mías)

- **Sin cupo:** el mantenimiento queda pendiente y se crea cuando vuelve a haber cupo. Avisa una sola
  vez por vencimiento.
- **Hora:** desde las 8 de la mañana del taller, según su zona horaria.
- **Atrasos:** si quedaron varios meses sin generar, crea una sola orden y sigue desde hoy. Al reanudar
  uno pausado, la próxima fecha es de hoy en adelante.
- **Precio fijo:** se guarda con su moneda. Si el servicio cambió de moneda, usa el precio de la lista y
  lo dice en el aviso, para no leer pesos como dólares.
- **Servicio que no se puede cargar** (eliminado, sin cotización del día): la orden se crea igual y el
  aviso dice qué falta.
- **Técnico que ya no está:** la orden queda sin asignar y el aviso lo dice.
- **Quién recibe el aviso:** administradores activos y el técnico asignado, en la campanita (el push
  sale solo).
- **Planes:** disponible en todos; cada orden cuenta para el límite como cualquier otra.

## Enfoques

1. **Tabla propia + tarea horaria (elegido).** Misma forma que los gastos recurrentes: una fila con su
   próxima fecha. No depende de que alguien entre al sistema.
2. **Convertir los turnos repetidos de la agenda en órdenes.** La agenda crea toda la serie de una vez,
   tiene tope de repeticiones, exige horario y está apagada en el taller que lo pidió.
3. **Generarlas al entrar al panel,** como los gastos recurrentes. Más simple, pero si nadie entra ese
   día la orden no aparece, y es justo lo que se quiere evitar.

## Sin duplicados

La orden guarda de qué mantenimiento y de qué fecha salió, con un índice único. Primero se crea la orden
y después se corre la fecha: si la tarea se corta en el medio, la corrida siguiente completa lo que
faltó en vez de crear otra o saltear el mes.

## Fuera de alcance

- Abono fijo que suma deuda sin trabajo hecho.
- Facturar o cobrar solo.
- Avisarle al cliente que viene la visita (lo cubre la agenda).
- Varias máquinas por mantenimiento.

## Agregado después de la revisión

- Con la suscripción suspendida no se crean órdenes ni se avisa: la fecha queda pendiente y la orden sale cuando el taller regulariza.
- El cupo se mira con `get_plan_limit`, el mismo límite que aplica la base al insertar.
- Al editar, la fecha viaja solo si se la cambió. No se puede poner un día que ya creó su orden.
