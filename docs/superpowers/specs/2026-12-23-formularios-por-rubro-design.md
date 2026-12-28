# Formularios que siguen el rubro del taller — diseño

Fecha: 2026-12-23 · Aprobado por el usuario en la conversación ("dale, arrancá con los cinco puntos para todos los rubros").

## Problema

Mientras no se eligió el tipo de equipo, la orden nueva y la recepción múltiple usan una configuración de reserva pensada para electrónica: piden PIN o código de acceso y número de serie, y sugieren fallas como "No conecta a red/WiFi", también en un taller mecánico. Además hay textos fijos ("Tipo de dispositivo", "Buscar por IMEI"), el informe de fallas comunes solo reconoce fallas de electrónica (12 de 67 órdenes en talleres mecánicos) y la importación de productos no conoce los tipos del taller.

## Qué cambia

1. **Sin tipo elegido, solo lo común.** Identificador, código de acceso, fallas sugeridas y accesorios aparecen al elegir el tipo, según su configuración.
2. **Un solo tipo activo = queda elegido.** En orden nueva, recepción múltiple, reparaciones express y presupuesto con equipo.
3. **Textos con las palabras del taller** (`equipo`, `equipoPlural`, `serie`), con el artículo correcto ("la pieza").
4. **Informe de fallas e importación** usan los tipos y las fallas configuradas del taller.
5. **Prueba automática por rubro** que falla si vuelve a aparecer algo de celulares.

## Lo que no cambia

- Talleres de celulares: al elegir "Celular" el PIN aparece igual que hoy. Su informe de fallas conserva los grupos actuales.
- Las órdenes ya cargadas: un código de acceso guardado se sigue viendo y editando. No hay migración.
- Fuera de alcance: cambiar el rubro con órdenes reales, un rubro de TV y audio, manual, landing y blog, plantillas de WhatsApp y email.

## Enfoques

- **A. Ocultar lo que depende del tipo hasta elegirlo (elegido).** Sirve para cualquier rubro, también los genéricos y los mixtos.
- B. Usar la configuración del rubro como reserva. Falla en genéricos y en talleres con tipos propios.
- C. Mostrar un campo solo si todos los tipos del taller lo usan. Los campos aparecen y desaparecen de forma difícil de explicar.
