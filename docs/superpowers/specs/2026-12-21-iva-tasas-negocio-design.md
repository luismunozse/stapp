# Tasas de IVA que usa el negocio — diseño corto

Fecha: 2026-12-21. Aprobado por el usuario ("dale, elegir las tasas que usa el negocio").
Sigue a `2026-12-21-iva-por-producto-design.md` (PR #810).

## Por qué

En Configuración → IVA y ARCA hay un solo campo "Tasa de IVA (%)". El cliente que
preguntó por el 10,5% cree que solo puede tener una tasa, aunque cada producto ya
puede tener la suya. Quien configura la facturación tiene que poder ver y decidir
ahí qué tasas usa su negocio.

## Enfoques

- **A. Elegir las tasas que se usan (elegido).** Casillas con las tasas del país
  y la tasa por defecto. El selector de cada producto ofrece solo las marcadas.
  Lleva una columna nueva (migración).
- B. Solo mostrar y explicar. Lista de tasas de solo lectura más un botón al
  Inventario. No lleva migración, pero no se configura nada. Descartado: no
  resuelve lo que pidió el usuario.

## Qué se ve

En la tarjeta IVA, en lugar del campo "Tasa de IVA (%)":

```
Tasas que usás        ☑ 21%  ☑ 10,5%  ☐ 27%  ☐ 0% (Sin IVA)
Tasa por defecto      (•) 21%  ( ) 10,5%
Los productos usan la tasa por defecto salvo que tengan otra en Inventario.
```

- Las casillas son las tasas del país (`getCountryConfig(pais).ivaOptions`).
- La tasa por defecto se elige entre las marcadas y es la `iva_tasa` actual del
  negocio.
- Se ve con la misma regla que el selector de producto (`ivaPorProductoVisible`:
  régimen con IVA, o Exento pero emitiendo Factura B). Hoy el campo se oculta solo
  con Exento; pasa a seguir esa regla.

## Reglas

- Columna nueva `organizations.iva_tasas NUMERIC[] NULL`. NULL significa "todas
  las del país", así los negocios que ya existen no cambian de comportamiento.
  La migración es la 452.
- Al guardar, el servidor exige:
  - al menos una tasa marcada;
  - cada tasa debe ser del país;
  - la tasa por defecto debe estar entre las marcadas;
  - no se puede desmarcar una tasa que tenga un producto activo del negocio
    (`inventario.iva_tasa`). El error dice cuántos productos la usan, por ejemplo
    "3 productos usan 10,5%. Cambiales la tasa antes de quitarla."
- `tasasIvaOrganizacion` devuelve `iva_tasas ?? ivaOptions del país`. Así toda la
  validación de producto (alta, edición, masiva, importación de precios) toma las
  tasas del negocio sin más cambios.
- El selector de IVA del producto ofrece "Usa la del negocio (X%)" más las tasas
  del negocio, que salen del contexto de configuración (`ivaTasasNegocio` desde
  `/api/configuracion/operativa`). Una tasa guardada que ya no está en la lista se
  sigue mostrando, como hoy.
- Las ventas y facturas ya hechas no cambian: cada línea guarda su tasa.

## Qué no entra

- No cambia cómo se calcula ni cómo se factura.
- El cajero sigue sin poder cambiar la tasa.
- El selector de IVA de las cotizaciones queda como está: es la tasa de toda la
  cotización, no la de un producto.

## Lo que decide quien lo construye

- La forma exacta de los controles (casillas o chips) y dónde va el texto de ayuda.
- Si el conteo de productos en uso se calcula en el PUT de configuración o en una
  función aparte.
