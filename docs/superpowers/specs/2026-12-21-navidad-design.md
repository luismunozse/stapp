# Decoración navideña de STApp

**Para qué:** que STApp se sienta viva y cercana en las fiestas (como Mercado Libre o PedidosYa) sin molestar a quien trabaja. Aprobado por el usuario el 2026-12-21.

**Qué se ve**
- Logo de STApp: gorrito que se balancea unos segundos y queda quieto, y lucecitas que titilan suave.
- Panel: guirnalda fina arriba del menú, para todos los talleres. Sin nieve.
- Landing e ingreso: logo y guirnalda, más nieve suave detrás del contenido (en la landing, solo en la portada).
- Fechas: del 8/12 al 6/1 inclusive, hora argentina, todos los años.

**Qué no se toca:** logo propio de los talleres, punto de venta, comprobantes, PDF, correos, catálogo público e ícono de la app.

**Restricciones:** sin librerías nuevas; modo claro y oscuro; con `prefers-reduced-motion` los adornos quedan quietos y no hay nieve; los adornos no reciben clics ni los lee el lector de pantalla; no mueven el resto de la página.

**Alternativas:** GIF/Lottie (más peso, no sigue el modo oscuro) e interruptor en superadmin (más trabajo, innecesario con fechas automáticas). Elegido: SVG y CSS propios.

**Decisión técnica:** la fecha se evalúa en el navegador después de hidratar, porque la landing es estática y el HTML guardado podría ser de otra fecha.

## Segunda parte (pedida el 2026-12-21)
- Gorro nuevo, vectorial, generado con ElevenLabs (`public/gorro-navidad.svg`).
- Ícono de la pestaña con gorro; no en el catálogo público. El ícono del acceso directo no cambia: queda guardado en el dispositivo y el gorro podría no irse.
- Saludo de 2,4 s al abrir la app instalada (acceso directo o Android), una vez por apertura y con 10 minutos de pausa. Se cierra con un toque.
