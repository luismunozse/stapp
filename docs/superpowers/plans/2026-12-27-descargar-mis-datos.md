# Descargar mis datos: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** que un administrador pueda descargar todos los datos, fotos y archivos de su taller.

**Architecture:** el ZIP de `/api/account/export` suma las planillas que faltan, con una tabla de configuración. Las fotos salen por dos rutas nuevas: una lista las partes y otra arma el ZIP de una parte. Un componente único se usa en Configuración, en la cuenta bloqueada y en "Eliminar el taller".

**Tech Stack:** Next.js App Router, Supabase (`supabaseAdmin`), fflate, Vitest.

**Spec:** docs/superpowers/specs/2026-12-27-descargar-mis-datos-design.md

## Global Constraints

- Sin migración. Leer la guía de `node_modules/next/dist/docs/` antes de tocar rutas o páginas.
- Solo ADMIN; 403 para superadmin y sesiones impersonadas. El taller sale siempre de la sesión.
- Todo paginado: PostgREST corta en 1000 filas. Un error de lectura corta la descarga, nunca deja una planilla vacía.
- No se exportan `password_dispositivo`, `public_token`, `search_vector` ni firmas en base64 dentro de las planillas.
- Partes de hasta 100 MB (`MAX_PARTE_BYTES = 100 * 1024 * 1024`), ordenadas por fecha de carga y clave.
- Textos en español rioplatense; pasar la regla `stapp/palabras-prohibidas`; usar `AroCarga`, no `Loader2`.

## Review Focus

- Una foto que ya no está en el Storage: se lista en `no-incluidos.csv` y el resto baja igual (Tarea 2).
- Dos órdenes sin código o con el mismo código: no se pisan archivos (Tarea 2).
- Taller sin fotos: la pantalla lo dice y no ofrece una parte vacía (Tareas 3 y 4).
- Más de 1000 órdenes: no se pierden repuestos ni servicios, que no tienen `organization_id` (Tarea 1).
- Se pide una parte que no existe: 404, no un ZIP vacío (Tarea 3).

---

### Task 1: Planillas que faltan en el ZIP

**Files:** Create `lib/account-deletion/export-datos.ts`; Modify `lib/account-deletion/export-organization.ts`; Test `__tests__/lib/account-deletion/export-datos.test.ts`

**Interfaces:** Produces `agregarDatosDelTaller(zip: ZipWriter, orgId: string, clientes: Row[]): Promise<string[]>` (nombres de los archivos agregados, para el LEEME).

- [ ] Prueba: con 1.001 órdenes, `repuestos_orden` se pide en tandas de 200 ids y ninguna fila se pierde.
- [ ] Prueba: `ordenes.csv` trae `cliente` y `tecnico` por nombre y no contiene la clave del equipo, el token ni la firma.
- [ ] Prueba: `ordenes_historial.csv` trae `codigo_orden` y `usuario`.
- [ ] Prueba: un error en cualquier tabla rechaza la promesa.
- [ ] Verlas fallar, implementar, verlas pasar, commit.

### Task 2: Lista y ZIP de archivos

**Files:** Create `lib/account-deletion/export-archivos.ts`; Test `__tests__/lib/account-deletion/export-archivos.test.ts`

**Interfaces:** Produces
`interface ArchivoTaller { clave: string; nombre: string; bytes: number; creado: string; fuente: { bucket: string; path: string } | { tabla: string; columna: string; id: string } }`,
`listarArchivos(orgId: string): Promise<ArchivoTaller[]>`,
`partirEnPartes(archivos: ArchivoTaller[], maxBytes?: number): ArchivoTaller[][]`,
`buildArchivosStream(org: { nombre: string }, archivos: ArchivoTaller[], parte: { n: number; total: number }): ReadableStream<Uint8Array>`.

- [ ] Pruebas de `partirEnPartes`: vacío da `[]`; ninguna parte pasa el tope; un archivo mayor al tope va solo; agregar uno más nuevo no cambia las partes anteriores.
- [ ] Pruebas de `listarArchivos`: fotos en `ordenes/<codigo>/`, firmas en base64 y de Storage, nombres únicos con códigos repetidos o vacíos; un path de otro taller se descarta.
- [ ] Pruebas de `buildArchivosStream`: contenido correcto; una foto que falla va a `no-incluidos.csv`.
- [ ] Verlas fallar, implementar, verlas pasar, commit.

### Task 3: Rutas

**Files:** Create `lib/account-deletion/export-acceso.ts`, `app/api/account/export/archivos/route.ts`, `app/api/account/export/archivos/parte/route.ts`; Modify `app/api/account/export/route.ts`, `vercel.json`; Test `__tests__/api/account-export-archivos.test.ts`

**Interfaces:** Produces `accesoAlRespaldo()` → `{ error: NextResponse } | { org, userId, email }` y `auditarRespaldo(...)`. `GET /api/account/export/archivos` → `{ archivos: number, bytes: number, partes: { n: number, archivos: number, bytes: number }[] }`. `GET /api/account/export/archivos/parte?n=2` → ZIP.

- [ ] Pruebas: 401, 403 por rol, 403 superadmin e impersonada, lista correcta, 404 con `n` inexistente o inválido, auditoría, `maxDuration` 300 igual en la ruta y en `vercel.json`.
- [ ] Verlas fallar, implementar, verlas pasar junto con `account-export.test.ts`, commit.

### Task 4: Pantalla

**Files:** Create `components/configuracion/descargar-mis-datos.tsx`, `app/(dashboard)/configuracion/mis-datos/page.tsx`; Modify `components/configuracion/ajustes.ts`, `components/configuracion/settings-nav.tsx`, `lib/asistente/panel-routes.ts`, `components/subscription/subscription-required-view.tsx`, `app/suscripcion-requerida/page.tsx`, `components/perfil/eliminar-taller-dialog.tsx`, `lib/manual-content.ts`; Test `__tests__/components/descargar-mis-datos.test.tsx`

**Interfaces:** Produces `DescargarMisDatos()` y `FotosYArchivos()` (esta última, sola, en el diálogo de eliminar).

- [ ] Pruebas: una parte muestra un solo botón; varias muestran "Parte 1 de 4"; sin archivos lo dice; si falla la lista ofrece reintentar; en la app Android pide usar el navegador; en la cuenta bloqueada solo aparece para administradores.
- [ ] Verlas fallar, implementar, verlas pasar, commit.

### Task 5: Cierre

- [ ] Batería completa en 3 partes, `tsc`, ESLint, medir el ZIP con datos reales de GuruTech en solo lectura, PR.
