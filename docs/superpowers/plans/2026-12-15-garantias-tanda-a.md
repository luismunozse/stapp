# Garantías tanda A (decidir bien) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que una garantía guarde alcance y exclusiones, que un reclamo guarde causa y fotos, que el ADMIN decida viendo la evidencia de la orden original con avisos de "esto no lo cubre", y que `/garantias` busque por IMEI o número de serie.

**Architecture:** Una migración (444) agrega columnas, una tabla de fotos de reclamo, un trigger para congelar exclusiones de venta y recrea `v_garantias` con `alcance`, `exclusiones` y `serie`. Un módulo puro `lib/garantias/cobertura.ts` concentra catálogos, avisos y texto de cobertura; las rutas existentes (entrega, alta/edición manual, reclamos, re-ingreso, configuración, PDF) lo consumen. El diálogo de decisión pasa a una hoja ancha con un panel de evidencia que reusa la tarjeta de daños y la de checklist en solo lectura.

**Tech Stack:** Next.js (versión del repo: leer `node_modules/next/dist/docs/` antes de tocar rutas), Supabase/Postgres vía `supabaseAdmin`, zod, vitest (tests de API con base en memoria, tests de migración por texto), Tailwind + componentes de `components/ui`.

**Spec:** `docs/superpowers/specs/2026-12-15-garantias-decidir-costo-recupero-design.md` (sección "Tanda A").

## Global Constraints

- Migración **444** (`supabase/migrations/444_garantias_cobertura_causa_evidencia.sql`), idempotente, `SET LOCAL lock_timeout = '3s';`, sin `BEGIN/COMMIT` propios, con `verify/444_probes.sql` y `rollback/444_rollback.sql`. Sin grants a anon/authenticated.
- `v_garantias` se recrea `WITH (security_invoker = true)` y se repite `REVOKE ALL ... FROM PUBLIC, anon, authenticated; GRANT SELECT ... TO service_role;`.
- Copy en voseo, "garantía" con tilde, sin palabras de la regla `stapp/palabras-prohibidas`, piso de 12px (`stapp/texto-minimo-12px`), `ResponsiveDialog`/`ConfirmDialog` (nunca `prompt/confirm/alert`), tokens con modo oscuro.
- Toda ruta nueva bajo `app/api/ordenes/[id]` va al sweep (`__tests__/lib/ordenes-subroutes-sweep.test.ts`). Esta tanda no crea ninguna ahí; las nuevas van bajo `app/api/garantias/`.
- `tsc` con `NODE_OPTIONS=--max-old-space-size=4096`, nunca en paralelo con otro `tsc`.
- Trabajo en el worktree `/home/alsan/Escritorio/stapp-garantias`, rama `feat/garantias-tanda-a`.
- El aviso "esto no lo cubre" **no bloquea** ni pide motivo extra.
- Máximo **6** fotos por reclamo; 5 MB por foto (mismo tope que `guardarFotoOrden`).

## Review Focus

1. **Datos viejos sin los campos nuevos:** garantías con `alcance` NULL y `exclusiones` vacías, y reclamos con `causa` NULL, se listan, se imprimen y se deciden sin romperse: el PDF no imprime "Cubre: null", el diálogo muestra "Sin especificar", y decidir un reclamo viejo no exige causa. → tests en Tasks 2, 5 y 7.
2. **Códigos inválidos o repetidos en `exclusiones`** que llegan por API (entrega, alta, edición, configuración): se rechazan con 400 los desconocidos y se deduplican los repetidos. → tests en Tasks 2 y 4.
3. **Línea de venta con varias series:** la búsqueda encuentra la garantía por cualquiera de sus series, y no aparece la serie de otra venta del mismo producto. → test en Task 6.
4. **Quién ve qué:** un TECNICO o VENDEDOR puede subir fotos al reclamo que registró dentro de su alcance, pero la evidencia completa y el cambio de causa al decidir son solo de ADMIN (403). → tests en Tasks 8 y 9.
5. **Foto que no entra:** al superar el límite de storage del plan, o la foto número 7, se rechaza sin dejar un archivo huérfano en el bucket. → test en Task 8.

---

### Task 1: Migración 444

**Files:**
- Create: `supabase/migrations/444_garantias_cobertura_causa_evidencia.sql`
- Create: `supabase/migrations/verify/444_probes.sql`
- Create: `supabase/migrations/rollback/444_rollback.sql`
- Test: `__tests__/garantias-cobertura-causa-migration.test.ts`

**Interfaces:**
- Produces (columnas): `garantias.alcance TEXT` CHECK `IN ('REPUESTO','MANO_OBRA','AMBOS')`; `garantias.exclusiones TEXT[] NOT NULL DEFAULT '{}'`; `garantias_venta.exclusiones TEXT[] NOT NULL DEFAULT '{}'`; `organizations.garantia_exclusiones_default TEXT[] NOT NULL DEFAULT '{}'`; `reclamos_garantia.causa TEXT` CHECK `IN ('MISMA_FALLA','FALLA_REPUESTO','FALLA_NUEVA','MAL_USO','OTRA')`; las tres columnas `exclusiones` con CHECK `<@ ARRAY['GOLPE','HUMEDAD','APERTURA_TERCEROS','MAL_USO_ELECTRICO']`.
- Produces (tabla): `reclamos_garantia_fotos (id TEXT PK DEFAULT gen_random_uuid()::text, reclamo_id TEXT NOT NULL FK reclamos_garantia ON DELETE CASCADE, organization_id TEXT NOT NULL FK organizations, storage_path TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, created_by TEXT FK users ON DELETE SET NULL, created_at TIMESTAMPTZ DEFAULT NOW())`, índice por `reclamo_id`, `organization_id` fijado por trigger BEFORE INSERT desde el reclamo (como hace la 401 con `reclamos_garantia`), RLS habilitada sin policies.
- Produces (trigger): BEFORE INSERT en `garantias_venta`: si `NEW.exclusiones` es NULL o vacío, copia `organizations.garantia_exclusiones_default` de `NEW.organization_id`.
- Produces (vista): `v_garantias` con tres columnas nuevas al final, en este orden: `alcance` (`g.alcance` / `NULL::TEXT` en venta), `exclusiones` (`g.exclusiones` / `gv.exclusiones`), `serie` (reparación: `o.imei`; venta: `(SELECT string_agg(s.numero_serie, ' ' ORDER BY s.numero_serie) FROM inventario_series s WHERE s.venta_id = v.id AND s.inventario_id = iv.inventario_id)`). El resto de la vista queda idéntico a la 401.
- Backfill: `UPDATE garantias g SET alcance = o.garantia_presupuesto_alcance FROM ordenes_servicio o WHERE o.id = g.orden_id AND g.alcance IS NULL AND o.garantia_presupuesto_alcance IN ('REPUESTO','MANO_OBRA','AMBOS')`.

- [ ] **Step 1: Escribir el test de texto** con `readBySuffix("_garantias_cobertura_causa_evidencia.sql")` y los helpers de `__tests__/helpers/sql-text`, siguiendo `__tests__/garantias-reclamos-unificados-migration.test.ts`. Casos:
  - `"arranca con lock_timeout y sin transacción propia"`
  - `"alcance con CHECK de los tres valores y sin NINGUNA"`: contiene `'REPUESTO', 'MANO_OBRA', 'AMBOS'` en el CHECK de `garantias.alcance` y no contiene `'NINGUNA'` en ese CHECK.
  - `"exclusiones solo del catálogo en las tres tablas"`: tres CHECK con `<@ ARRAY['GOLPE', 'HUMEDAD', 'APERTURA_TERCEROS', 'MAL_USO_ELECTRICO']`.
  - `"causa con los cinco valores"`.
  - `"fotos de reclamo con FK en cascada, organization_id por trigger y RLS"`.
  - `"la venta congela las exclusiones de la org al crearse"`: trigger BEFORE INSERT ON garantias_venta que lee `garantia_exclusiones_default`.
  - `"v_garantias se recrea con security_invoker, las columnas nuevas y los permisos"`: `WITH (security_invoker = true)`, `AS alcance`, `AS exclusiones`, `AS serie`, `REVOKE ALL ON public.v_garantias FROM PUBLIC, anon, authenticated` y `GRANT SELECT ON public.v_garantias TO service_role`.
  - `"backfill del alcance desde el presupuesto"`.
  - `"rollback y probes existen"`: `readByMarker("rollback", "Rollback de garantias_cobertura_causa_evidencia")` y `readByMarker("verify", "Verificación de garantias_cobertura_causa_evidencia")` no vacíos.
- [ ] **Step 2:** `npx vitest run __tests__/garantias-cobertura-causa-migration.test.ts` → FAIL (no existe el archivo).
- [ ] **Step 3: Escribir la migración**, con un encabezado que explique cada punto como las 400–402, y el `COMMENT ON VIEW` actualizado ("Migraciones 400, 401 y 444"). El rollback recrea la vista de la 401 tal cual y borra columnas, tabla y trigger. Los probes verifican: columnas y CHECK presentes, `security_invoker` en `pg_class.reloptions`, ACL de la vista, que el trigger existe, y un insert de prueba en `garantias_venta` dentro de un savepoint que toma el default.
- [ ] **Step 4:** el test → PASS.
- [ ] **Step 5:** `node scripts/db-run.mjs supabase/migrations/444_garantias_cobertura_causa_evidencia.sql` (dry-run, ROLLBACK) → sin error, y que el UPDATE del backfill informe cuántas filas tocaría. **No aplicar** (`--apply` solo cuando el dueño lo pida, después del merge).
- [ ] **Step 6: Commit** `feat(garantias): migración 444 de cobertura, causa y fotos de reclamo`.

### Task 2: Módulo de cobertura

**Files:**
- Create: `lib/garantias/cobertura.ts`
- Test: `__tests__/lib/garantias-cobertura.test.ts`

**Interfaces:**
- Consumes: `ALCANCE_GARANTIA_LABELS` de `lib/garantias/condiciones.ts`.
- Produces:
  - `EXCLUSIONES_GARANTIA = ["GOLPE","HUMEDAD","APERTURA_TERCEROS","MAL_USO_ELECTRICO"] as const`, `type ExclusionGarantia`, `EXCLUSION_LABELS: Record<ExclusionGarantia,string>` = `GOLPE: "Golpes o caídas"`, `HUMEDAD: "Humedad o líquidos"`, `APERTURA_TERCEROS: "Equipo abierto o reparado por terceros"`, `MAL_USO_ELECTRICO: "Sobretensión o cargador no original"`.
  - `ALCANCES_CUBIERTOS = ["REPUESTO","MANO_OBRA","AMBOS"] as const`, `type AlcanceCubierto`.
  - `CAUSAS_RECLAMO = ["MISMA_FALLA","FALLA_REPUESTO","FALLA_NUEVA","MAL_USO","OTRA"] as const`, `type CausaReclamo`, `CAUSA_RECLAMO_INFO: Record<CausaReclamo,{label:string; ayuda:string}>`:
    - `MISMA_FALLA`: "Volvió la misma falla" / "El problema que se reparó volvió a aparecer."
    - `FALLA_REPUESTO`: "Falló el repuesto" / "La pieza que se colocó o se vendió dejó de funcionar."
    - `FALLA_NUEVA`: "Falla nueva" / "Es un problema distinto del que se reparó."
    - `MAL_USO`: "Mal uso" / "Golpe, humedad, sobretensión u otro daño por el uso."
    - `OTRA`: "Otra" / "Ninguna de las anteriores: contalo en la descripción."
  - `esAlcanceCubierto(v: unknown): v is AlcanceCubierto`, `esCausaReclamo(v: unknown): v is CausaReclamo`.
  - `normalizarExclusiones(v: unknown): { ok: true; valor: ExclusionGarantia[] } | { ok: false; error: string }`: null/undefined → `[]`; no-array o código desconocido → error `"Hay una exclusión de garantía que no existe"`; deduplica y ordena según el catálogo.
  - `avisosCobertura(p: { causa: CausaReclamo | null; alcance: AlcanceCubierto | null }): { texto: string; tono: "advertencia" | "info" }[]` con los textos exactos de la spec: `MAL_USO` → "La causa indicada es mal uso" (advertencia); `FALLA_NUEVA` → "Es una falla nueva, distinta de la reparada" (advertencia); `FALLA_REPUESTO` + `MANO_OBRA` → "La garantía cubre solo mano de obra" (advertencia); `MISMA_FALLA` + `REPUESTO` → "La garantía cubre solo el repuesto" (info). Sin causa → `[]`.
  - `textoCobertura(p: { alcance: AlcanceCubierto | null; exclusiones: readonly string[] }): string | null`: `"Cubre: <label>."` si hay alcance, `"No cubre: <labels separados por coma>."` si hay exclusiones (códigos desconocidos se ignoran), unidos por `\n`; `null` si no hay nada.

- [ ] **Step 1: Tests** (nombres → aserciones):
  - `"normalizarExclusiones acepta vacío y null"` → `[]`.
  - `"normalizarExclusiones deduplica y ordena por catálogo"`: `["HUMEDAD","GOLPE","HUMEDAD"]` → `["GOLPE","HUMEDAD"]`.
  - `"normalizarExclusiones rechaza un código desconocido"`: `["AGUA"]` → `ok:false`.
  - `"avisos: mal uso y falla nueva avisan con cualquier alcance"`.
  - `"avisos: falla del repuesto con solo mano de obra"` → un aviso de advertencia con el texto exacto.
  - `"avisos: misma falla con solo repuesto es informativo"` → tono `"info"`.
  - `"avisos: sin causa (reclamo viejo) no avisa"` → `[]`.
  - `"textoCobertura sin datos es null"` (alcance null, exclusiones `[]`).
  - `"textoCobertura arma las dos líneas"`: `{alcance:"AMBOS", exclusiones:["GOLPE","HUMEDAD"]}` → `"Cubre: Repuesto y mano de obra.\nNo cubre: Golpes o caídas, Humedad o líquidos."`.
- [ ] **Step 2:** `npx vitest run __tests__/lib/garantias-cobertura.test.ts` → FAIL.
- [ ] **Step 3:** Implementar `lib/garantias/cobertura.ts` (sin dependencias de servidor).
- [ ] **Step 4:** → PASS.
- [ ] **Step 5: Commit** `feat(garantias): catálogos de cobertura, causa y avisos`.

### Task 3: Exclusiones por defecto en la configuración

**Files:**
- Modify: `lib/garantias/config.ts` (`ConfigGarantiasOrg`, `CONFIG_GARANTIAS_DEFAULT`, `configGarantiasDeFila`, `validarConfigGarantias`)
- Modify: `components/configuracion/garantias-config.tsx`
- Test: `__tests__/lib/garantias-config.test.ts`, `__tests__/api/configuracion-garantias.test.ts`

**Interfaces:**
- Consumes: `normalizarExclusiones`, `EXCLUSIONES_GARANTIA`, `EXCLUSION_LABELS` (Task 2).
- Produces: `ConfigGarantiasOrg.exclusionesDefault: ExclusionGarantia[]` (default `[]`), leído de `garantia_exclusiones_default`; el PUT acepta `exclusionesDefault` y escribe `garantia_exclusiones_default`. El tipo de `update` en `ResultadoValidacionConfig` pasa a admitir `string[]`.

- [ ] **Step 1: Tests**: `"configGarantiasDeFila lee las exclusiones por defecto y tolera la columna faltante"` (fila sin la columna → `[]`; con `["HUMEDAD"]` → `["HUMEDAD"]`); `"validarConfigGarantias guarda exclusionesDefault normalizadas"`; `"validarConfigGarantias rechaza una exclusión desconocida"` (`ok:false`, error de Task 2); en la API: `"PUT exclusionesDefault persiste y GET la devuelve"`.
- [ ] **Step 2:** correr los dos archivos → FAIL.
- [ ] **Step 3:** Implementar. En la pantalla, un grupo "Exclusiones por defecto" con un casillero por código (`EXCLUSION_LABELS`) y la ayuda: "Vienen marcadas al entregar una reparación y se aplican solas a las garantías de venta."
- [ ] **Step 4:** → PASS.
- [ ] **Step 5: Commit** `feat(garantias): exclusiones por defecto de la organización`.

### Task 4: Alcance y exclusiones al crear y editar una garantía de reparación

**Files:**
- Modify: `app/api/ordenes/[id]/entregar/route.ts` (schema e insert, líneas ~26 y ~334–345)
- Modify: `app/api/garantias/route.ts` (POST, `garantiaSchema` e insert ~186)
- Modify: `app/api/garantias/[id]/route.ts` (PUT, `updateGarantiaSchema`)
- Modify: `app/api/ordenes/[id]/route.ts` (~233: sumar `organizationGarantiaExclusionesDefault`)
- Modify: `components/ordenes/entrega-dialog.tsx`, `components/ordenes/orden-detail.tsx` (pasar el default), `components/garantias/garantia-card.tsx` (alta y edición)
- Modify: `lib/garantias/condiciones.ts`: borrar `notasGarantiaConAlcance` (queda sin uso)
- Test: `__tests__/api/garantias-fase0.test.ts` (entrega), `__tests__/api/garantias-alcance-sucursal.test.ts` o archivo nuevo `__tests__/api/garantias-cobertura-alta.test.ts` (POST/PUT)

**Interfaces:**
- Consumes: `esAlcanceCubierto`, `normalizarExclusiones` (Task 2); columnas de Task 1.
- Produces: body de entrega `alcanceGarantia?: AlcanceCubierto | null`, `exclusionesGarantia?: string[]`; POST `/api/garantias` acepta `alcance` y `exclusiones`; PUT `/api/garantias/[id]` acepta `alcance` (nullable) y `exclusiones`. Las respuestas de garantía suman `alcance` y `exclusiones`.
- Regla de la entrega: `alcance` = el que manda la UI; si no viene, `orden.garantia_presupuesto_alcance` cuando es REPUESTO/MANO_OBRA/AMBOS; si no, NULL. `exclusiones` = lo que manda la UI normalizado; si no viene, `garantia_exclusiones_default` de la org. Las notas se guardan tal cual (ya no se les agrega "Alcance: …").

- [ ] **Step 1: Tests**: `"entrega guarda el alcance del presupuesto si la UI no manda uno"`; `"entrega guarda alcance y exclusiones que manda la UI y no toca las notas"` (notas `"Pantalla"` quedan `"Pantalla"`); `"entrega sin exclusiones toma las de la org"`; `"entrega con una exclusión desconocida responde 400 y no entrega"`; `"POST /api/garantias guarda alcance y exclusiones deduplicadas"`; `"PUT /api/garantias/[id] cambia el alcance a null (sin especificar)"`.
- [ ] **Step 2:** → FAIL.
- [ ] **Step 3:** Implementar. Validar las exclusiones **antes** de entregar (un 400 no puede dejar la orden entregada). En el diálogo de entrega, debajo de "Días de garantía": selector "Qué cubre" con `Sin especificar` + los tres `ALCANCE_GARANTIA_LABELS` (precargado del presupuesto), y "No cubre" con los cuatro casilleros (precargados del default de la org). Mismos dos campos en el alta y la edición de `garantia-card.tsx`.
- [ ] **Step 4:** → PASS; `npx vitest run __tests__/api/garantias-` (todo el grupo) sigue verde.
- [ ] **Step 5: Commit** `feat(garantias): alcance y exclusiones en la entrega y en el alta manual`.

### Task 5: Cobertura en los PDF

**Files:**
- Modify: `lib/garantias/config.ts` (`bloquesTerminosGarantia`)
- Modify: `lib/pdf.ts` (`lineasTerminosGarantia`, `GarantiaVentaPDFData`, `ComprobanteEntregaPDFData` y sus llamadas en ~3350 y ~3673)
- Modify: `app/api/ordenes/[id]/comprobante-entrega/route.ts` (~61: leer `alcance, exclusiones`), `app/api/ventas/[id]/garantia/[garantiaId]/pdf/route.ts` (~61: leer `exclusiones`)
- Test: `__tests__/lib/garantia-entrega-pdf.test.ts`, `__tests__/lib/garantias-config.test.ts`

**Interfaces:**
- Consumes: `textoCobertura` (Task 2).
- Produces: `bloquesTerminosGarantia(condicionesEntrega, terminosOrg, cobertura?: { alcance: string | null; exclusiones: readonly string[] })`: si `textoCobertura` no es null, va **primero** un bloque `{ titulo: "Cobertura", texto }`. `lineasTerminosGarantia` recibe el mismo `cobertura` opcional y se lo pasa. Ambos `PDFData` suman `cobertura?: { alcance: string | null; exclusiones: string[] } | null`.

- [ ] **Step 1: Tests**: `"bloques: la cobertura va primero"`; `"bloques: sin cobertura queda como antes"` (mismo resultado que hoy con alcance null y `[]`); en el test del PDF de entrega, `"el comprobante imprime Cubre y No cubre"` (texto extraído contiene `"Cubre: Solo repuesto."` y `"No cubre: Humedad o líquidos."`).
- [ ] **Step 2:** → FAIL.
- [ ] **Step 3:** Implementar. En venta `alcance` siempre es null: imprime solo "No cubre".
- [ ] **Step 4:** → PASS.
- [ ] **Step 5: Commit** `feat(garantias): cobertura en el comprobante de entrega y el certificado`.

### Task 6: Lista unificada con cobertura y búsqueda por IMEI o número de serie

**Files:**
- Modify: `lib/garantias/listado.ts` (`COLUMNAS_VISTA_GARANTIAS`, `FilaVistaGarantia`, `GarantiaListada`, `mapearFilaGarantia`, `aplicarBusqueda`)
- Modify: `components/garantias/garantias-list.tsx` (~444 placeholder)
- Modify: `__tests__/api/garantias-reclamos-fixture.ts` (la vista en memoria suma `alcance`, `exclusiones`, `serie`)
- Test: `__tests__/api/garantias-unificadas.test.ts`

**Interfaces:**
- Produces: `FilaVistaGarantia.alcance: string | null`, `.exclusiones: string[] | null`, `.serie: string | null`; `GarantiaListada.cobertura: { alcance: AlcanceCubierto | null; exclusiones: ExclusionGarantia[] }` (valores desconocidos → null / se filtran). `aplicarBusqueda` agrega `serie.ilike.%${t}%`.
- Placeholder: `"Buscar por cliente, orden, venta, certificado, IMEI o serie"` y, con teléfono visible, `"Buscar por cliente, teléfono, orden, venta, certificado, IMEI o serie"`.

- [ ] **Step 1: Tests**: `"busca una reparación por IMEI"`; `"busca una venta por cualquiera de las series de la línea"` (línea con series `A1 B2`, buscar `B2` la encuentra); `"no trae la garantía de otra venta del mismo producto"`; `"cada fila trae su cobertura (vieja: alcance null y exclusiones vacías)"`.
- [ ] **Step 2:** → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** → PASS.
- [ ] **Step 5: Commit** `feat(garantias): búsqueda por IMEI o serie y cobertura en la lista`.

### Task 7: Causa del reclamo

**Files:**
- Modify: `lib/garantias/reclamos.ts` (`COLUMNAS_RECLAMO`, `ParametrosRegistro`, `registrarReclamo`, `ParametrosDecision`, `decidirReclamo`, `ParametrosReingresoOrden`, `reingresoDesdeOrden`)
- Modify: `lib/garantias/formato.ts` (`ReclamoGarantiaRow`, `ReclamoGarantiaApi`, `formatReclamo`: suma `causa`)
- Modify: `app/api/garantias/reclamos/route.ts` (`registroSchema`), `app/api/garantias/reclamos/[id]/route.ts` (`decisionSchema`), `app/api/ordenes/[id]/reingreso/route.ts` (`reingresoSchema`)
- Modify: `components/garantias/registrar-reclamo-dialog.tsx`, `components/garantias/reingreso-garantia-dialog.tsx`, `components/garantias/reclamos-timeline.tsx` (mostrar la causa)
- Modify (tests existentes que registran reclamos, para mandar `causa`): `__tests__/api/garantias-reclamos-flujo.test.ts`, `__tests__/api/garantias-reingreso-tecnico-original.test.ts` y cualquier otro que llame a esos POST (`grep -rln "garantias/reclamos/route\|ordenes/\[id\]/reingreso/route" __tests__`)
- Test: `__tests__/api/garantias-reclamos-causa.test.ts`

**Interfaces:**
- Consumes: `CAUSAS_RECLAMO`, `CAUSA_RECLAMO_INFO`, `esCausaReclamo` (Task 2).
- Produces: `registrarReclamo({..., causa: CausaReclamo})` (obligatoria; sin ella `ErrorReclamo(400, "CAUSA_REQUERIDA", "Elegí la causa del reclamo.")`); `decidirReclamo({..., causa?: CausaReclamo | null})`: si viene, se guarda junto con la decisión (aceptar o rechazar); si no, no se toca. POST registro y POST re-ingreso exigen `causa: z.enum(CAUSAS_RECLAMO)`; PUT decisión acepta `causa` opcional. `ReclamoGarantiaApi.causa: CausaReclamo | null`.

- [ ] **Step 1: Tests**: `"registrar sin causa responde 400 CAUSA_REQUERIDA"`; `"registrar guarda la causa y la devuelve"`; `"el atajo del menú exige y guarda la causa"`; `"el ADMIN corrige la causa al aceptar"`; `"decidir un reclamo viejo sin causa funciona sin mandarla"`; `"la causa sale en la línea de tiempo del reclamo"`.
- [ ] **Step 2:** → FAIL. Agregar `causa` a los tests existentes que registran reclamos; deben seguir pasando.
- [ ] **Step 3:** Implementar. En los dos diálogos, un grupo de opciones (radio) obligatorio con `label` y `ayuda` de cada causa, antes de la descripción; el botón queda deshabilitado hasta elegir una.
- [ ] **Step 4:** `npx vitest run __tests__/api/garantias- __tests__/components/garantia-card.test.tsx` → PASS.
- [ ] **Step 5: Commit** `feat(garantias): causa obligatoria en los reclamos nuevos`.

### Task 8: Fotos del reclamo

**Files:**
- Modify: `lib/storage.ts`: `uploadReclamoPhoto(orgId: string, reclamoId: string, file: Buffer, mime: string): Promise<UploadResult>`, path `${orgId}/reclamos/${reclamoId}/${uuid}.${ext}` en el bucket `FOTOS_ORDENES`
- Create: `lib/garantias/fotos-reclamo.ts`: `guardarFotoReclamo(input: { organizationId: string; reclamoId: string; data: string; mime: string; userId: string }): Promise<{ foto: FotoReclamo } | { error: NextResponse }>` y `listarFotosReclamo(organizationId: string, reclamoId: string): Promise<FotoReclamo[]>` (firmadas con `firmarCampo("FOTOS_ORDENES", …, { campoPath: "storage_path", prefijo: organizationId })`); `type FotoReclamo = { id: string; url: string; createdAt: string }`; `FOTOS_RECLAMO_MAX = 6`
- Create: `app/api/garantias/reclamos/[id]/fotos/route.ts` (GET, POST) y `app/api/garantias/reclamos/[id]/fotos/[fotoId]/route.ts` (DELETE)
- Modify: `components/garantias/registrar-reclamo-dialog.tsx` (subir fotos después de crear el reclamo)
- Test: `__tests__/api/garantias-reclamos-fotos.test.ts`

**Interfaces:**
- Consumes: `leerReclamo` (exportarlo desde `lib/garantias/reclamos.ts`) y `leerGarantiaEnAlcance` para el alcance; `enforcePlanLimit`, `updateStorageUsage`, `deleteFile`, `base64ToBuffer`, como hace `lib/fotos/guardar-foto-orden.ts`.
- Reglas: POST, cualquier rol con la garantía del reclamo en su alcance, solo con el reclamo abierto (PENDIENTE o ACEPTADO); body `{ data, mime }` (mime `image/*`); la 7ª → `400 "Un reclamo admite hasta 6 fotos."`; si falla el insert o el límite del plan, se borra el archivo subido. GET, mismo alcance. DELETE, solo ADMIN o quien la subió.
- UI: en el diálogo de registro, un campo "Fotos (opcional, hasta 6)" que acepta `image/*` con `capture="environment"`; tras el POST del reclamo se suben en serie; si alguna falla, el reclamo queda registrado y un toast avisa cuántas no se subieron.

- [ ] **Step 1: Tests**: `"un vendedor sube una foto al reclamo que registró"`; `"la séptima foto se rechaza"`; `"sin espacio en el plan se rechaza y no queda archivo"` (mock de `enforcePlanLimit`/`updateStorageUsage`; aserción sobre `deleteFile`); `"un técnico fuera de alcance recibe 404"`; `"no se suben fotos a un reclamo rechazado"`; `"GET devuelve URLs firmadas"`.
- [ ] **Step 2:** → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** → PASS.
- [ ] **Step 5: Commit** `feat(garantias): fotos del reclamo`.

### Task 9: Evidencia y avisos al decidir

**Files:**
- Create: `app/api/garantias/reclamos/[id]/evidencia/route.ts` (GET, solo ADMIN)
- Create: `components/garantias/evidencia-reclamo.tsx`
- Modify: `components/garantias/decidir-reclamo-dialog.tsx` (pasa a `ResponsiveDialog` ancho, `max-w-5xl`, dos columnas en desktop y apiladas en mobile)
- Modify: `components/ordenes/danos/estado-fisico-card.tsx` y `components/checklist/checklist-card.tsx`: prop `soloLectura?: boolean` que oculta todas las acciones de edición
- Test: `__tests__/api/garantias-reclamos-evidencia.test.ts`, `__tests__/components/decidir-reclamo-dialog.test.tsx`

**Interfaces:**
- Consumes: `avisosCobertura`, `CAUSA_RECLAMO_INFO`, `EXCLUSION_LABELS`, `ALCANCE_GARANTIA_LABELS` (Tasks 2 y 7); `listarFotosReclamo` (Task 8); `PUT /api/garantias/reclamos/[id]` con `causa` (Task 7).
- Produces: `GET /api/garantias/reclamos/[id]/evidencia` → `{ reclamo: { id, estado, descripcion, causa, fecha }, garantia: { origen, alcance, exclusiones, diaVencimiento }, avisos: { texto, tono }[], fotosReclamo: FotoReclamo[], ordenOriginal: { id, numero } | null, venta: { id, numero, fecha, producto, serie } | null }`. TECNICO y VENDEDOR → 403 `SOLO_ADMIN`.
- Panel derecho (reparación): pestañas *Fotos de recepción* (GET `/api/ordenes/{id}/fotos?tipo=INGRESO`, grilla que se amplía al tocar), *Daños* (`<EstadoFisicoCard ordenId soloLectura />`) y *Checklist* (`<ChecklistCard ordenId soloLectura />`). Venta: datos de la venta. Vacíos: "No se cargaron fotos al recibir el equipo", etc.
- Columna izquierda: descripción, causa (selector editable; si cambia, se manda en el PUT de la decisión), "Qué cubre" ("Sin especificar" si es null), "No cubre" (o "Sin exclusiones"), avisos (advertencia en tono amber, info en tono neutro; los dos con texto y no solo color), fotos del reclamo. Botones Aceptar / Rechazar como hoy (rechazar sigue pidiendo motivo).

- [ ] **Step 1: Tests API**: `"el ADMIN recibe la evidencia de un reclamo de reparación con avisos"` (causa `FALLA_REPUESTO` + alcance `MANO_OBRA` → aviso "La garantía cubre solo mano de obra"); `"un reclamo de venta trae la venta y no la orden"`; `"un vendedor recibe 403"`; `"un reclamo viejo sin causa ni alcance trae avisos vacíos"`. **Tests de componente**: `"muestra los avisos y la cobertura"`; `"cambiar la causa la manda al aceptar"` (fetch mockeado; el body del PUT trae `causa`); `"las tarjetas de evidencia van en solo lectura"` (no hay botón "Agregar daño").
- [ ] **Step 2:** → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** → PASS.
- [ ] **Step 5: Commit** `feat(garantias): evidencia y avisos de cobertura al decidir un reclamo`.

### Task 10: Verificación final y PR

- [ ] **Step 1:** `npx vitest run` → todo verde (anotar los flaky conocidos si aparecen: upgrade-modal, orden-creada-modal-papel, pos-checkout-validacion-sincronica; se re-corren).
- [ ] **Step 2:** `NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit` → 0 errores.
- [ ] **Step 3:** `npx eslint` sobre los archivos tocados → sin errores (incluye `stapp/palabras-prohibidas` y `stapp/texto-minimo-12px`).
- [ ] **Step 4:** Dry-run de la 444 de nuevo contra prod → OK.
- [ ] **Step 5:** Push y PR `feat(garantias): cobertura, causa, evidencia y búsqueda por serie (tanda A)` con el resumen, la migración a aplicar después del merge y el checklist de prueba en prod (entregar con exclusiones, imprimir el comprobante, registrar un reclamo con causa y fotos, decidirlo viendo la evidencia, buscar por IMEI). Pie: `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
