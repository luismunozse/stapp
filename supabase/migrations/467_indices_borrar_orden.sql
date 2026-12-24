-- 467: borrar una orden deja de recorrer tablas enteras.
--
-- Al borrar una orden, Postgres busca en cada tabla que la referencia (y en las que
-- referencian a sus garantías y presupuestos) las filas a borrar o a desvincular. Estas
-- cuatro columnas no tenían índice, así que cada borrado leía la tabla completa.
--
-- Medido en producción el 2026-12-24: 525 borrados, 1.050 ms en promedio y 7.467 ms el
-- más lento, con el corte en 8 s (57014). Ese día uno lo pasó y la app respondió 500.
-- En una base local con los mismos tamaños: de 76 ms a 17 ms.
--
--   user_notifications.orden_id          266 mil filas, 78 MB   66% del tiempo
--   notification_logs.garantia_id         50 mil filas, 40 MB   12% del tiempo
--   cotizaciones.convertida_a_orden_id  1.575 filas, 12 MB
--   cotizaciones.revision_de            1.575 filas, 12 MB
--
-- Parciales (IS NOT NULL): la búsqueda de la referencia siempre es por un valor concreto,
-- y las filas sin valor no ocupan lugar en el índice.
--
-- Sin CONCURRENTLY para que corra en la transacción de db-run. Crear cada índice frena
-- las escrituras de su tabla mientras dura. Si no consigue el bloqueo en 3 s, corta sin
-- cambiar nada y se reintenta.
--
-- Solo agrega índices: no cambia datos ni comportamiento. Idempotente.
-- Rollback: rollback/467_rollback.sql.

SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

CREATE INDEX IF NOT EXISTS user_notifications_orden_idx
  ON public.user_notifications (orden_id) WHERE orden_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS notification_logs_garantia_idx
  ON public.notification_logs (garantia_id) WHERE garantia_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS cotizaciones_convertida_a_orden_idx
  ON public.cotizaciones (convertida_a_orden_id) WHERE convertida_a_orden_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS cotizaciones_revision_de_idx
  ON public.cotizaciones (revision_de) WHERE revision_de IS NOT NULL;
