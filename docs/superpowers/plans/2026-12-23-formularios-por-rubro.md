# Formularios por rubro — plan

**Goal:** que ningún taller vea campos ni textos de celulares que no le corresponden.

**Architecture:** la decisión "qué campos pide este tipo" sigue en `useTipoDispositivoConfig`; ahora distingue "sin tipo" de "tipo sin configuración". Los textos salen de `useTerminologia` con ayudas de artículo en `lib/terminologia.ts`. El informe y la importación reciben los tipos del taller como dato de entrada de funciones puras.

**Spec:** docs/superpowers/specs/2026-12-23-formularios-por-rubro-design.md

## Global Constraints

- Sin migraciones. Sin cambios en los datos guardados.
- Textos de vos, tildes correctas (regla `stapp/palabras-prohibidas`).
- El rubro de electrónica conserva PIN, IMEI y los grupos del informe de fallas.

## Review Focus

- Orden vieja de un tipo desactivado: al editarla se ve su identificador, y el código de acceso si lo tenía.
- Borrador restaurado mientras los tipos todavía cargan: no aparece el PIN.
- Término femenino ("Pieza"): "Datos de la pieza", no "del pieza".
- Planilla con "Autos" o "camioneta / suv": cae en el tipo del taller.
- Lista de tipos vacía o con error: la importación sigue y no inventa tipos.

## Tareas

- [x] **1. Configuración sin tipo.** `hooks/use-tipo-dispositivo-config.ts`: `codigo === ""` → `showImei=false`, `showPassword=false`, `problemasComunes=[]`, `accesoriosDisponibles=[]`. Tipo desconocido o sin config → `configDeCodigo(codigo)` (`lib/rubros/config-tipo.ts`: la del pack que tenga ese código, si no `FALLBACK_CONFIG` con `password.visible=false`). `resolverAccesoriosDisponibles` usa lo mismo.
- [x] **2. Tipo único.** `lib/tipo-unico.ts`: `tipoUnico(tipos): T | null`. Se aplica en los cuatro formularios sin pisar un tipo ya elegido.
- [x] **3. Textos.** `lib/terminologia.ts`: `conArticulo("Pieza") → "la pieza"`, `conDe("Pieza") → "de la pieza"`, `pluralConArticulo`, `concordar(termino, "requerido", "requerida")`. Reemplazo en órdenes, recepción, presupuestos, clientes, garantías, técnicos, reportes, configuración y seguimiento público.
- [x] **4. Informe de fallas.** `lib/reportes/fallas-comunes.ts`: `contarFallas(ordenes, tipos)`. Primero los grupos de electrónica (salvo en tipos de un rubro curado que no es electrónica); si ninguno coincide, las fallas configuradas del tipo. Máximo 15 filas.
- [x] **5. Importación.** `resolveTipoDispositivo(raw, tipos?)`: código o nombre del taller primero, después los alias de electrónica solo si el taller tiene ese tipo; si no, `TODOS`. La plantilla de ejemplo sale del rubro.
- [x] **6. Prueba por rubro.** Para cada pack: orden nueva y recepción, sin tipo y con cada tipo; fuera de electrónica no puede aparecer IMEI, PIN, patrón, código de acceso, celular, dispositivo ni WiFi.
- [x] **7. Verificación.** `tsc`, `eslint`, `vitest` completos y recorrido en pantalla.
