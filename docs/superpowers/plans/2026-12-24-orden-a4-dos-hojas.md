# Orden A4 en 2 hojas: plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** opción `A4X2` que imprime la orden de ingreso en una hoja para el cliente y otra para el taller.

**Architecture:** módulo nuevo `lib/pdf-orden-dos-hojas.ts` con un cursor que fluye entre páginas y puede medir sin dibujar. `generateOrdenPDF` lo llama solo para `A4X2` en ingreso y sin `soloCliente`.

**Tech Stack:** pdf-lib, vitest, Postgres (Supabase).

**Spec:** docs/superpowers/specs/2026-12-24-orden-a4-dos-hojas-design.md

## Global Constraints

- Términos: 11 pt; mínimo 9 pt; nunca se cortan.
- Ningún texto de las hojas nuevas por debajo de 8,5 pt, salvo las etiquetas dentro del dibujo de daños.
- El código de acceso nunca aparece en una hoja del cliente.
- El dibujo A4, A5 y A6 no cambia (`orden-pdf-a4-pin` y `orden-pdf-compact` siguen verdes).

## Review Focus

- Términos de 3000 caracteres: salen enteros y la firma queda después del último.
- Falla de varios párrafos: sigue en otra hoja, sin pisar el pie.
- 30 daños marcados más términos largos: nada se sale de la hoja.
- Orden entregada o PDF de WhatsApp con el taller en `A4X2`: la hoja de siempre.
- Una palabra sin espacios más ancha que la hoja (un enlace): se parte.

## Tareas

- [x] **1. El valor.** `lib/orden-papel.ts`: `OrdenPapel` suma `"A4X2"`, `ORDEN_PAGE_POINTS.A4X2 = [595, 842]`, opción después de A4. Migración `465_orden_papel_dos_hojas.sql`, su rollback (pasa `A4X2` a `A4`) y prueba de que el CHECK acepta lo mismo que ofrece la app.
- [x] **2. Las hojas.** `generateOrdenDosHojasPDF(data: OrdenPDFData): Promise<Buffer>` y el desvío en `generateOrdenPDF`. `dibujarEstadoFisico` suma `grande?: boolean`; `drawPatternLock`, un tamaño de celda opcional. Pruebas en `__tests__/lib/orden-pdf-dos-hojas.test.ts`, incluidas las cinco de Review Focus.
- [x] **3. Aviso en la A4 de una hoja** cuando los términos pasan de 6 renglones.
- [x] **4. Pantalla.** `OrdenPapelAviso({ papel })` junto a los dos selectores y texto de ayuda en Configuración.
- [x] **5. Verificación.** Ver las hojas en imagen, tipos, lint y pruebas completas.
