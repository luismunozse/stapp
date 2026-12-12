-- ============================================================================
-- 438: identificador del equipo en el turno (patente en un taller automotor)
-- ============================================================================
-- El turno guardaba tipo, marca y modelo, pero no el identificador del equipo.
-- En un taller mecánico ese dato es la patente, y es lo que el taller quiere ver
-- en el recuadro de la agenda ("Ford Fiesta · AB123CD") en vez del nombre del
-- cliente. La columna es genérica: la etiqueta sale de la terminología de la org
-- (clave "serie": "Patente", "Número de cuadro / motor", "Número de serie"...).
--
-- Al generar la orden desde el turno, el valor pasa al campo identificador de la
-- orden (ordenes_servicio.imei, que en automotor se muestra como "Patente").
-- ============================================================================

ALTER TABLE turnos ADD COLUMN IF NOT EXISTS numero_serie TEXT;

COMMENT ON COLUMN turnos.numero_serie IS
  'Identificador del equipo (patente, N° de serie, IMEI). Etiqueta según terminologia.serie de la org.';
