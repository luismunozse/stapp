# Orden A4 en 2 hojas (cliente y taller)

Fecha: 2026-12-24 · Migración 465 (amplía los valores de `orden_formato_papel`)

## Problema

Un taller pidió que la orden de ingreso salga en dos hojas, una para el cliente y
otra para el técnico, para que los términos se lean: hoy van en letra 6 y muchos
clientes tienen problemas de visión. Además, en A4 solo se imprimen los primeros 6
renglones de los términos y el resto se pierde sin aviso (unos 14 talleres).

## Enfoques

1. **Una opción más en "Tamaño de hoja"** (elegido). Se guarda por taller o se
   elige en cada impresión, con los selectores que ya existen. Nadie cambia de
   hoja sin pedirlo.
2. **Cambiar el A4 para todos.** Más simple, pero 390 talleres gastarían el doble
   de papel sin haberlo pedido.
3. **Agrandar el diseño de A5.** Ya tiene dos páginas, pero está pensado para
   entrar siempre en una hoja y, si no entra, recorta los términos.

## Qué se hace

- Valor nuevo `A4X2`: "A4 en 2 hojas (cliente y taller)".
- **Hoja del cliente:** datos, falla, accesorios, estado físico, trabajo, montos,
  retiro, términos, QR y firma. Texto principal en 11.
- **Términos:** en letra 11. Si no entran en la hoja bajan hasta 9. Si tampoco,
  vuelven a 11 y siguen en otra hoja; la firma va al final de los términos. Nunca
  se cortan.
- **Hoja del taller:** número grande, cliente, equipo, código de acceso, montos,
  fecha prometida, falla, trabajo, accesorios, observaciones, chequeo de ingreso y
  renglones para anotar.
- **Código de acceso:** solo en la hoja del taller. El PDF pide una sola cara y la
  pantalla lo avisa, porque con doble faz quedaría en el dorso de la del cliente.
- **A4 de una hoja:** igual que hoy, más un renglón que avisa cuando los términos
  no entraron completos.

## Fuera de alcance

- La hoja de entrega: con `A4X2` sale la A4 de siempre.
- El PDF que se comparte por WhatsApp y el ticket térmico.
- La doble faz en A5 y A6, que ya imprimen el código de acceso en la página 2.

## Orden de salida

La migración va antes del deploy: con el CHECK viejo, guardar la opción nueva
haría fallar toda la pantalla de Configuración.
