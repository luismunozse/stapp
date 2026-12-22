# Spinner único de STApp

**Para qué:** que siempre se note que el sistema está trabajando y nadie toque dos veces. Aprobado por el usuario el 2026-12-21 ("el teléfono y el aro girando").

**Qué se ve**
- Esperas grandes: teléfono del logo con un aro que gira alrededor (con gorro en temporada).
- Botones y campos: el aro solo.
- Al cambiar de pantalla: el grande en el área de contenido, con el menú visible. Aparece recién a los 200 ms para no parpadear.
- Las siluetas grises que ya existen se quedan. Nunca se tapa la pantalla entera.
- Avisa al lector de pantalla; con movimiento reducido el aro queda quieto y se lee "Cargando…".

**Alternativas:** aro simple en todos lados (menos identidad) o cambiar solo el dibujo (seguirían los estilos mezclados y el menú sin respuesta).

**Entrega**
1. Componentes y cambio de pantalla (`loading.tsx` en el panel y en cada sección con varias pantallas, porque Next usa el de la sección donde cambia la ruta).
2. Reemplazo de los ~300 sueltos por módulo; punto de venta, caja y cobros al final.
