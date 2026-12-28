# Mantenimientos automáticos: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** que la orden de un mantenimiento periódico se cree sola el día que corresponde.

**Architecture:** tabla `mantenimientos` con `proxima_fecha`; una tarea horaria crea la orden de los que vencieron según la hora de cada taller. La orden guarda `mantenimiento_id` + `mantenimiento_fecha` con índice único: se inserta primero y se corre la fecha después, así un corte se completa en la corrida siguiente sin duplicar.

**Tech Stack:** Next.js (rutas en `app/api`), Supabase (`supabaseAdmin`), zod, SWR, Radix, vitest.

**Spec:** docs/superpowers/specs/2026-12-28-mantenimientos-automaticos-design.md

## Global Constraints

- Migración **470**, aditiva e idempotente, con `rollback/` y `verify/`. Se aplica ANTES del deploy y solo con OK del usuario.
- Solo ADMIN: rutas con `requireAdmin`, sección oculta para el resto.
- No se llama a `queueNotification` (le escribe al cliente).
- Fechas `YYYY-MM-DD` en la zona horaria del taller (`todayInTimeZone`), nunca `new Date()` local.
- Frecuencias: 1, 2, 3, 6, 12 meses. Hora de generación: desde las 8 del taller.
- `IconButton` y `Button` dentro de un `<form>` llevan `type="button"`. Nada de `Loader2`. Textos en rioplatense, "Profesional", 12 px como mínimo.
- Una corrida de vitest por vez en el worktree (comparten `.vite`).

## Review Focus

- Día 31 en meses cortos: usa el último día y al mes siguiente vuelve al 31 (Tarea 1).
- Corte entre crear la orden y correr la fecha: la corrida siguiente completa el servicio y no duplica (Tarea 3).
- Atraso de varios meses o reanudar uno pausado: una sola orden, no una por mes (Tareas 1 y 2).
- Precio fijo en pesos cuando el servicio pasó a dólares: no se cobra el número en la moneda equivocada (Tarea 3).
- Sin cupo durante días: un solo aviso, no uno por hora (Tarea 3).

---

### Task 1: Fechas

**Files:** Create `lib/mantenimientos/fechas.ts`; Test `lib/mantenimientos/__tests__/fechas.test.ts`

**Interfaces — Produces:**
- `FRECUENCIAS: readonly [1, 2, 3, 6, 12]`
- `siguienteFecha(actual: string, dia: number, cadaMeses: number): string`
- `proximaDesde(desde: string, actual: string, dia: number, cadaMeses: number): string` — `actual` si ya es ≥ `desde`; si no, avanza de a `cadaMeses` hasta llegar.
- `textoFrecuencia(dia: number, cadaMeses: number): string`

- [ ] Test que falla:

```ts
expect(siguienteFecha("2027-01-31", 31, 1)).toBe("2027-02-28")
expect(siguienteFecha("2027-02-28", 31, 1)).toBe("2027-03-31")
expect(siguienteFecha("2027-11-05", 5, 3)).toBe("2028-02-05")
expect(proximaDesde("2027-05-10", "2027-01-05", 5, 1)).toBe("2027-06-05")
expect(proximaDesde("2027-01-05", "2027-01-05", 5, 1)).toBe("2027-01-05")
expect(proximaDesde("2027-05-10", "2027-01-05", 5, 6)).toBe("2027-07-05")
expect(textoFrecuencia(5, 1)).toBe("Día 5 de cada mes")
expect(textoFrecuencia(5, 3)).toBe("Día 5, cada 3 meses")
expect(textoFrecuencia(5, 12)).toBe("Día 5, una vez por año")
```

- [ ] Verlo fallar, implementar con `Date.UTC`, verlo pasar, commit.

### Task 2: Migración 470 y rutas

**Files:** Create `supabase/migrations/470_mantenimientos.sql`, `rollback/470_rollback.sql`, `verify/470_probes.sql`, `lib/mantenimientos/mantenimiento.ts`, `app/api/mantenimientos/route.ts`, `app/api/mantenimientos/[id]/route.ts`; Modify `lib/audit.ts` (entidad `mantenimientos`), `lib/account-deletion/export-datos.ts` (`mantenimientos.csv`); Test `__tests__/api/mantenimientos.test.ts`, `__tests__/mantenimientos-migration.test.ts`

**Tabla `mantenimientos`:** `id`, `organization_id` (CASCADE), `cliente_id` NOT NULL (CASCADE), `sucursal_id` (SET NULL), `servicio_id` (SET NULL), `variante`, `tipo_dispositivo` NOT NULL, `descripcion` NOT NULL (1..120), `precio_fijo` ≥ 0, `precio_fijo_moneda` USD/EUR/NULL, `tecnico_id` (SET NULL), `dia_del_mes` 1..31, `cada_meses` IN (1,2,3,6,12), `proxima_fecha` DATE NOT NULL, `activo`, `aviso_sin_cupo_fecha` DATE, `created_by` (SET NULL), `created_at`, `updated_at`. Índice parcial `(proxima_fecha) WHERE activo` e índice `(organization_id, cliente_id)`. RLS activa, solo `service_role`.
**`ordenes_servicio`:** `mantenimiento_id` (SET NULL), `mantenimiento_fecha` DATE, índice único parcial `(mantenimiento_id, mantenimiento_fecha) WHERE mantenimiento_id IS NOT NULL`.

**Interfaces — Produces:**
- `MANTENIMIENTO_SELECT: string`, `mantenimientoSchema` (zod), `formatMantenimiento(fila): Mantenimiento`
- Cuerpo: `{ clienteId, servicioId, variante?: string|null, tipoDispositivo, descripcion, precioFijo?: number|null, tecnicoId?: string|null, proximaFecha: "YYYY-MM-DD", cadaMeses }`. `dia_del_mes` sale del día de `proximaFecha`; `precio_fijo_moneda`, de la moneda actual del servicio.
- `GET /api/mantenimientos?clienteId=` → `{ data: Mantenimiento[] }`; `POST` → 201; `PUT /[id]` (mismo cuerpo sin `clienteId`); `PATCH /[id]` `{ activo }`; `DELETE /[id]`.

- [ ] Tests de ruta que fallan: 403 si no es ADMIN; 400 si el cliente, el servicio o el técnico son de otro taller; 400 si `proximaFecha` es anterior a hoy en el taller; 400 si `cadaMeses` es 4; guarda `dia_del_mes: 31` para `2027-01-31`; guarda la moneda del servicio junto al precio fijo; `PATCH {activo:true}` con fecha vieja la lleva a hoy o después; toda consulta filtra por `organization_id`.
- [ ] Test de migración que falla: columnas, índice único, RLS y sin acceso de anon ni authenticated.
- [ ] Implementar, verlos pasar. Correr la migración y sus probes en prod en modo de prueba (termina en ROLLBACK). Commit.

### Task 3: Generar la orden

**Files:** Create `lib/mantenimientos/generar.server.ts`, `lib/mantenimientos/avisar.server.ts`, `app/api/cron/mantenimientos/route.ts`; Modify `vercel.json`, `lib/cron-config.ts` (`HORA_MANTENIMIENTOS_LOCAL = 8` y la entrada en `CRON_JOBS`), `app/api/superadmin/run-cron/route.ts` si lista las rutas a mano; Test `__tests__/lib/mantenimientos-generar.test.ts`, `__tests__/api/cron-mantenimientos.test.ts`

**Interfaces — Consumes:** `siguienteFecha`, `proximaDesde`, `agregarLineaServicio`, `getNextOrderNumberByType`, `checkPlanLimit`, `isPlanLimitError`, `descuentoClientePct`, `aplicarDescuento`, `tecnicoAsignable`, `getPrincipalId`.
**Produces:** `generarOrdenDeMantenimiento(m, hoy: string): Promise<"creada" | "sin_cupo">`; `avisarAlTaller({ organizationId, tecnicoId, ordenId, clienteId, title, body, actionUrl })`.

Orden de los pasos: cupo → número → insertar (23505 = ya existe: se retoma esa orden) → línea del servicio si falta → evento "Orden creada por un mantenimiento programado" → correr `proxima_fecha` solo si sigue siendo la leída → aviso.

- [ ] Tests que fallan, uno por regla: crea la orden RECIBIDO con servicio y precio vigente; aplica el precio fijo; aplica el descuento mayorista solo al precio vigente; precio fijo en otra moneda usa el de la lista y lo avisa; servicio eliminado crea la orden y lo avisa; técnico borrado queda sin asignar y lo avisa; sucursal inactiva usa la principal; orden anterior abierta sale en el aviso; 23505 completa la línea sin crear otra; sin cupo no gasta número, avisa una vez y no corre la fecha; atraso de tres meses crea una y sigue desde hoy; nunca llama a `queueNotification`.
- [ ] Tests del cron: exige autorización; no genera antes de las 8 del taller; `?force=1` saltea la hora pero no la fecha; un error en uno no frena al resto; corta por tiempo; está en `vercel.json` cada hora.
- [ ] Implementar, verlos pasar, commit.

### Task 4: Pantalla

**Files:** Create `components/clientes/detalle/cliente-mantenimientos.tsx`, `components/clientes/detalle/mantenimiento-form.tsx`; Modify `components/clientes/detalle/cliente-detalle.tsx` (pestaña Órdenes en el celular), `lib/manual-content.ts`; Test `__tests__/components/cliente-mantenimientos.test.tsx`

**Interfaces — Consumes:** las rutas de la Tarea 2, `textoFrecuencia`, `SelectorVariante`, `MoneyInput`, `AvisoNoCargo`.

Campos: Servicio, Modelo (solo si el servicio tiene), Tipo de equipo, Descripción, Primera orden (fecha; "Próxima orden" al editar), Se repite, Precio ("El de la lista" / "Uno fijo para este cliente"), Técnico.

- [ ] Tests que fallan: no se ve si no es ADMIN; vacío explica para qué sirve; error de carga ofrece Reintentar y no dice que no hay; lista servicio, descripción, precio, frecuencia y próxima orden; crear manda el cuerpo de la Tarea 2; Pausar y Reanudar mandan `{activo}`; eliminar pide confirmación; un servicio en $0 sin precio fijo lo aclara.
- [ ] Implementar, verlos pasar, commit.

### Task 5: Verificación y PR

- [ ] tsc, lint y suite completa (de a una corrida). Informar por nombre lo que falle.
- [ ] Revisión del diff completo con ojos frescos.
- [ ] PR con la migración explicada. Pedir OK para aplicar la 470, mergear y probar en prod con GuruTech.
