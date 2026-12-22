# Plan: tasas de IVA que usa el negocio

Rama `feat/iva-tasas-negocio` en `../stapp-iva-tasas`. Diseño: `docs/superpowers/specs/2026-12-21-iva-tasas-negocio-design.md`.

## Tarea 1 — Migración 452
- `supabase/migrations/452_iva_tasas_negocio.sql`: agrega `organizations.iva_tasas NUMERIC[] NULL`, con un CHECK de que cada valor esté entre 0 y 100 y la lista no esté vacía.
- `rollback/452_rollback.sql` y `verify/452_probes.sql` (la columna existe).

## Tarea 2 — Tasas del negocio en `lib/inventario-iva.ts`
- `tasasIvaDelNegocio(org)` es pura: devuelve `iva_tasas` filtradas a las del país, o las del país si es NULL o queda vacía.
- `tasasIvaOrganizacion` lee `pais, iva_tasas` y usa esa función. Con eso, alta, edición, masiva e importación de precios validan sin otros cambios.
- `validarTasasNegocio(pais, tasas, porDefecto)` devuelve el mensaje de error o null. Pide al menos una, todas del país, y la de por defecto entre las marcadas.
- Tests unitarios de las tres.

## Tarea 3 — Guardar en `PUT /api/configuracion`
- Acepta `ivaTasas: number[]` junto con `ivaTasa`, y valida con `validarTasasNegocio` (400 si falla).
- Para cada tasa que se quita, cuenta los productos activos de la org con esa `iva_tasa`. Si hay alguno, devuelve 409: "3 productos usan 10,5%. Cambiales la tasa antes de quitarla."
- El GET de configuración y `/api/configuracion/operativa` devuelven `ivaTasasNegocio` (la lista efectiva). Si la columna no existe todavía, siguen andando con las del país.
- Tests en `__tests__/api/configuracion-iva-tasas.test.ts`: guarda, sin tasas, por defecto no marcada, tasa ajena al país, tasa en uso, NULL = todas.

## Tarea 4 — Pantalla de Configuración
- En `configuracion-form.tsx` el campo "Tasa de IVA (%)" se reemplaza por las casillas "Tasas que usás" y la elección "Tasa por defecto" entre las marcadas.
- Se muestra con `ivaPorProductoVisible` (ya viene del GET) en lugar de `ivaRegimen !== "EXENTO"`.
- Al desmarcar la de por defecto, pasa a la primera marcada. El 409 se muestra como error del guardado.
- Test de componente: casillas, cambio de la de por defecto y envío de `ivaTasas`.

## Tarea 5 — Selector de IVA del producto
- `currency-context.tsx` expone `ivaTasasNegocio` desde la configuración operativa.
- `selector-iva-producto.tsx` usa esa lista (si falta, las del país) y conserva la tasa guardada que ya no está.
- Test del selector con tasas reducidas.

## Cierre
- Suite completa, tsc (de a uno, con 6 GB) y lint.
- Push y PR solo cuando digas. Después: dry-run de la 452 en prod, aplicarla, merge y prueba con GuruTech, cada paso con tu ok.
