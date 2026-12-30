# Saludo de Año Nuevo 2027

**Para qué:** que STApp les agradezca a los talleres haberla elegido y les desee un buen 2027, sin interrumpir a quien trabaja. Aprobado por el usuario el 2026-12-30.

**Qué se ve**
- Un sobre azul noche y dorado en la barra del panel. Se sacude un instante cada 7 segundos, cinco veces, hasta que la persona lo abre. Nunca se abre solo.
- Al abrirlo, una tarjeta de noche (igual en claro y en oscuro) con una ciudad junto al río y el taller iluminado. El 2026 plateado se deshace en chispas que forman un 2027 dorado, y a los 2 segundos empiezan los fuegos. Dura unos 9 segundos y queda quieto.
- Un toque en el cielo lanza otro fuego. La pista aparece recién cuando termina el show.
- En la computadora, la escena va al lado del texto; en el celular, arriba.
- Firma: el logo de STApp. El mensaje es de la app, no de Luis.

**Texto exacto**
> **Gracias por elegir STApp**
>
> Este año nos confiaron sus órdenes, sus clientes y las cuentas de su taller. Sabemos lo que eso vale y les agradecemos que nos hayan elegido para acompañarlos en el trabajo de todos los días.
>
> En 2027 vamos a seguir mejorando STApp para que cada día les resulte más simple. Les deseamos un año con salud, buen trabajo y tiempo para disfrutarlo.
>
> **¡Feliz 2027!**

**Fechas:** del 31/12/2026 a las 00:00 al 6/1/2027 a las 23:59, en la hora de cada taller. El 1 es viernes y muchos vuelven el lunes 4. El año va fijo: no reaparece.

**Restricciones:** sin librerías nuevas ni migración; los fuegos van en un canvas que se apaga solo al terminar; el resto anima solo `transform` y `opacity`. Con `prefers-reduced-motion` se ve una foto fija del mejor momento. Sin canvas queda la escena con el 2027.

**Segunda versión (2026-12-30):** la primera, con fuegos dibujados en SVG, no convenció al usuario, que pidió mejores animaciones y mejor diseño. Se descartó una librería de fuegos o un video: pesan más y no permiten que las chispas formen el número.

**Alternativas:** abrirse solo (interrumpe, descartado ya en Navidad) o salir solo al abrir la app instalada (no lo ve quien entra desde el navegador). Elegido: el sobre en la barra, como en Navidad.

**Fuera de alcance:** el "¡Felices fiestas!" de la apertura de la app instalada queda como está.

## Plan

El saludo de Navidad venció el 25/12/2026 y no vuelve: se reemplaza en lugar de sumar otro al lado.

1. `lib/anio-nuevo.ts`: `ventanaSaludoAnioNuevo(zonaHoraria?: string | null): { inicio: number; fin: number }`. Una zona inválida usa la argentina. Sale `finSaludoNavidad` de `lib/navidad.ts`.
2. `hooks/use-saludo-anio-nuevo.ts` (era `use-saludo-navidad.ts`): el reloj se reprograma en cada borde, para que aparezca y se vaya con la pantalla abierta. Clave nueva: haber leído el de Navidad no cuenta como leído.
3. `components/shared/saludo-anio-nuevo.tsx` (era `saludo-navidad.tsx`): `SaludoAnioNuevoBoton` y `SaludoAnioNuevoVentana`. Estilos en `app/globals.css` ("anio-").
4. `lib/fuegos-artificiales.ts`: el motor (`FuegosArtificiales`, `CambioDeNumero`), sin React, y `components/shared/cielo-anio-nuevo.tsx`: la escena.
5. `components/layout/navbar.tsx`: usa los nuevos.

**Casos a cuidar:** pantalla abierta desde el 30 (aparece a medianoche); pantalla abierta el 6 (se va a medianoche); computadora suspendida; almacenamiento bloqueado; otra persona en la misma computadora; zona horaria mal guardada; celular de 360 px.
