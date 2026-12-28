# Dibujo de vehículo en el estado físico — Diseño y plan

Fecha: 2026-12-22. Aprobado por el usuario en la conversación. Pedido de un taller automotor.

**Por qué:** los tipos AUTO, CAMIONETA y UTILITARIO caían en el dibujo genérico: un recuadro vacío con frente y dorso.

**Qué:** un dibujo por tipo con cuatro lados: Frente, Atrás, Izquierdo y Derecho. Se usa en recepción, detalle, seguimiento y PDF.

**Enfoques:** (a) dibujos vectoriales en el catálogo existente, elegido: pantalla y PDF usan los mismos trazos;
(b) fotos o PNG, descartado: no respetan modo oscuro ni el PDF vectorial. "Atrás" reutiliza la vista `dorso`;
los lados son vistas nuevas `izquierdo` y `derecho`, y el derecho es el izquierdo espejado.

**Reglas**
- Las órdenes ya marcadas sobre el genérico se siguen viendo sobre el genérico (también si solo tienen pins de diagnóstico).
- El texto de tickets y PDF nombra el lado con la etiqueta del dibujo ("atrás", no "dorso").
- PDF: con más de dos vistas se elige entre una fila o dos, la que dibuje más grande.
- Fuera de alcance: motos y bicicletas (siguen con el genérico), fotos por daño.

**Tareas**
1. Migración 453: ampliar el CHECK de `orden_danos.vista`, con rollback y verify. Va en prod antes del deploy.
2. Catálogo y mapeo de tipos; `VistaId` y el schema zod.
3. Diagrama según el primer pin; etiquetas en las líneas; distribución del PDF.
4. Revisar a ojo los dibujos y el PDF. Tests, tsc y lint.
