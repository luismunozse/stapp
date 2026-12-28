# Descargar mis datos

Aprobado por el usuario el 2026-12-27.

## Para qué

Quien quiera irse de STApp tiene que poder llevarse todo. Hoy el respaldo ZIP no trae órdenes, inventario ni fotos, y solo se llega desde "Eliminar el taller".

## Qué ve el administrador

Una sección "Descargar mis datos" en Configuración. La misma sección aparece en la pantalla de cuenta bloqueada. En "Eliminar el taller", el respaldo trae las planillas nuevas y un enlace lleva a la sección para bajar las fotos.

    Descargar mis datos
      Datos del taller (planillas)     [Descargar]
      Fotos y archivos · 385 MB
         Parte 1 de 4                  [Descargar]
         Parte 2 de 4                  [Descargar]

- Solo administradores, en todos los planes. Ni el superadmin ni una sesión impersonada, igual que el respaldo actual.
- **Datos:** lo que ya trae el ZIP, más órdenes con su historial (cambios de estado, notas, quién y cuándo), repuestos, servicios, cobros, garantías y reclamos, presupuestos, inventario y sus movimientos, vehículos y proveedores. También, porque salen de la misma forma: caja, turnos, servicios, compras y checklists.
- **Fotos y archivos:** una carpeta por número de orden con fotos y firmas; aparte, fotos de inventario, comprobantes de gastos y adjuntos de proveedores. En partes de unos 100 MB.
- Lo que no se pudo incluir se lista en un archivo dentro del ZIP.

## Qué no hace

- No genera el PDF de cada orden: sus datos van en las planillas.
- No incluye las imágenes propias del catálogo público.
- No hay copias automáticas a un almacenamiento propio.
- No lleva migración.

## Formas consideradas

1. **En partes, armadas al momento (elegida).** Si una se corta, se repite solo esa.
2. Un solo archivo con todo: en talleres grandes se corta y hay que empezar de cero.
3. Prepararlo aparte y mandar un enlace por correo: obliga a guardar copias temporales con datos personales.

## Datos de producción (2026-12-27)

125 talleres con archivos. El mayor: 385 MB y 1.554 archivos. Tres pasan de 100 MB. Archivo más grande: 4,1 MB. Taller con más órdenes: 2.581.

## Decisiones técnicas (propias)

- Las partes se cortan por fecha de carga: un archivo nuevo cae siempre al final y no corre las partes ya bajadas.
- El peso sale de las filas de la base, no de listar el Storage (sería un pedido por orden).
- Cada parte tiene hasta 240 s: la conciliación de notas de crédito espera 5 minutos y exige que ninguna función dure tanto. El armado no espera al navegador, pero la función sigue viva hasta que termina de bajar: con 60 s, una conexión de 10 Mbps cortaría 100 MB.
- Las firmas de recepción y entrega están en la base como PNG en base64: salen como archivo en la carpeta de la orden y no como texto en la planilla.
- No se exportan la clave de desbloqueo del equipo, el token público de seguimiento ni las columnas internas de búsqueda.
- En la app Android, las fotos se bajan desde el navegador: el guardado nativo pasa el archivo entero por memoria. Los datos sí se bajan desde la app.
- Cada descarga queda en la auditoría.
