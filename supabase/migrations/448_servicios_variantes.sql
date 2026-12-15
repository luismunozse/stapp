-- 448: variantes de precio de un servicio.
--
-- Un mismo servicio ("Cambio de pantalla") cuesta distinto según el modelo del
-- equipo. Hasta ahora el taller tenía que cargar un servicio por modelo. Ahora
-- el servicio guarda una lista de variantes con nombre y precio
-- ([{"nombre": "iPhone 12", "precio": 85000}, ...]); al agregarlo a una orden o
-- a un presupuesto se elige la variante y la línea queda como
-- "Cambio de pantalla – iPhone 12" con el precio de esa variante.
--
-- JSONB en el mismo servicio en vez de una tabla aparte: las variantes no se
-- consultan solas, viajan siempre con su servicio (el GET del catálogo ya trae
-- la fila entera) y se editan juntas en el mismo formulario. La línea de la
-- orden guarda su propio snapshot de nombre y precio (300), así que editar o
-- borrar una variante no cambia órdenes viejas.
--
-- Lista vacía = servicio con precio único, el comportamiento de siempre. El
-- precio de cada variante está en la misma moneda que el servicio (365).
-- La API valida forma, nombres únicos y precios; acá solo se exige que sea una
-- lista.

ALTER TABLE servicios
  ADD COLUMN IF NOT EXISTS variantes JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE servicios DROP CONSTRAINT IF EXISTS servicios_variantes_es_lista;
ALTER TABLE servicios
  ADD CONSTRAINT servicios_variantes_es_lista CHECK (jsonb_typeof(variantes) = 'array');

COMMENT ON COLUMN servicios.variantes IS
  'Variantes de precio [{nombre, precio}] en la moneda del servicio (448). Vacía = precio único.';

NOTIFY pgrst, 'reload schema';
