import { rowsToCsv } from "./export-csv"
import { fetchAllRows, fetchByIds, type Row } from "./leer-filas"
import type { ZipWriter } from "./zip"

/**
 * Planillas del respaldo que no son fiscales: órdenes con su historial,
 * presupuestos, inventario, proveedores, caja y turnos.
 *
 * Las tablas con columnas que no se exportan llevan la lista explícita: la
 * clave del equipo del cliente, los tokens públicos y las firmas en base64
 * (van como archivo, ver export-archivos.ts). Con "*" esas firmas además se
 * leerían enteras solo para descartarlas.
 */
const ORDENES_COLUMNAS =
  "id, codigo_orden, numero_orden, estado, cliente_id, telefono_contacto, tecnico_id, dispositivo, tipo_dispositivo, marca, color, imei, accesorios, " +
  "problema_reportado, diagnostico, trabajo_a_realizar, observaciones, notas_internas, notas_entrega, " +
  "presupuesto, costo_final, sena, metodo_pago_sena, total_cobrado, estado_cobro, descuento_cobro, motivo_sin_cobro, tipo_cambio, " +
  "fecha_ingreso, fecha_prometida, fecha_completado, fecha_entrega, presupuesto_aprobado_portal, presupuesto_fecha_aprobacion, " +
  "garantia_presupuesto_dias, garantia_presupuesto_alcance, es_reingreso, orden_origen_id, garantia_origen_id, recepcion_id, vehiculo_id, sucursal_id, " +
  "horas_trabajadas, costo_mano_obra, porcentaje_comision, comision_pagada, fecha_pago_comision, recibido_por, entregado_por_user_id, metadata"

const PRESUPUESTOS_COLUMNAS =
  "id, numero_cotizacion, tipo, estado, orden_id, cliente_id, subtotal, iva_porcentaje, iva, total, descuento_global_tipo, descuento_global_valor, tipo_cambio, " +
  "notas, terminos, fecha_vencimiento, fecha_aprobacion, fecha_rechazo, motivo_rechazo, equipo_snapshot, checklist_snapshot, " +
  "veredicto, diagnostico_tecnico, causa_dano, presentado_ante, venta_id, convertida_a_orden_id, revision_de, reemplazada_por, " +
  "cupon_codigo, cupon_descuento, origen, created_by, created_at, updated_at, deleted_at"

const CHECKLIST_COLUMNAS = "id, orden_id, template_id, valores, notas, created_at, updated_at"

const RECEPCIONES_COLUMNAS =
  "id, numero, codigo, sucursal_id, cliente_id, terminos_aceptados, recibido_por, observaciones, descuento_tipo, descuento_valor, created_by, created_at"

/** Tablas con `organization_id`. */
const DEL_TALLER: Array<{ archivo: string; tabla: string; columnas?: string }> = [
  { archivo: "ordenes_historial.csv", tabla: "orden_eventos" },
  { archivo: "ordenes_cobros.csv", tabla: "cobros_orden" },
  { archivo: "ordenes_danos.csv", tabla: "orden_danos" },
  { archivo: "recepciones.csv", tabla: "recepciones", columnas: RECEPCIONES_COLUMNAS },
  { archivo: "garantias.csv", tabla: "garantias" },
  { archivo: "garantias_venta.csv", tabla: "garantias_venta" },
  { archivo: "garantias_reclamos.csv", tabla: "reclamos_garantia" },
  { archivo: "vehiculos.csv", tabla: "vehiculos" },
  { archivo: "inventario_movimientos.csv", tabla: "movimientos_inventario" },
  { archivo: "inventario_series.csv", tabla: "inventario_series" },
  { archivo: "inventario_lotes.csv", tabla: "inventario_lotes" },
  { archivo: "proveedores_contactos.csv", tabla: "proveedor_contactos" },
  { archivo: "servicios.csv", tabla: "servicios" },
  { archivo: "caja_movimientos.csv", tabla: "movimientos_caja" },
  { archivo: "turnos.csv", tabla: "turnos" },
  { archivo: "mantenimientos.csv", tabla: "mantenimientos" },
]

/** Columnas que no le dicen nada a quien abre la planilla. */
const OMITIR_SIEMPRE = ["organization_id", "search_vector"]

type Nombres = Map<string, string>

const texto = (v: unknown): string => (v === null || v === undefined ? "" : String(v))

function mapa(filas: Row[], nombre: (f: Row) => string): Nombres {
  return new Map(filas.map((f) => [String(f.id), nombre(f)]))
}

export const codigoDeOrden = (o: Row): string => texto(o.codigo_orden) || texto(o.numero_orden) || texto(o.id)

/** Escribe las planillas y devuelve sus nombres, para el LEEME. */
export async function agregarDatosDelTaller(zip: ZipWriter, orgId: string, clientes: Row[]): Promise<string[]> {
  const delTaller = (q: any) => q.eq("organization_id", orgId)
  const escritos: string[] = []

  // Nunca "*" en users: tiene contraseñas y claves de dos pasos.
  const usuarios = await fetchAllRows("users", "id, nombre", delTaller)
  const ordenes = await fetchAllRows("ordenes_servicio", ORDENES_COLUMNAS, delTaller)
  const inventario = await fetchAllRows("inventario", "*", delTaller)
  const proveedores = await fetchAllRows("proveedores", "*", delTaller)
  const presupuestos = await fetchAllRows("cotizaciones", PRESUPUESTOS_COLUMNAS, delTaller)
  const compras = await fetchAllRows("ordenes_compra", "*", delTaller)

  const nombreUsuario = mapa(usuarios, (u) => texto(u.nombre))
  // Cada id conocido suma una columna legible al principio de la fila.
  const legibles: Array<[string, string, Nombres]> = [
    ["orden_id", "codigo_orden", mapa(ordenes, codigoDeOrden)],
    ["cotizacion_id", "numero_presupuesto", mapa(presupuestos, (p) => texto(p.numero_cotizacion))],
    ["orden_compra_id", "numero_compra", mapa(compras, (c) => texto(c.numero_oc))],
    ["cliente_id", "cliente", mapa(clientes, (c) => texto(c.nombre))],
    ["tecnico_id", "tecnico", nombreUsuario],
    ["usuario_id", "usuario", nombreUsuario],
    ["created_by", "usuario", nombreUsuario],
    ["inventario_id", "producto", mapa(inventario, (i) => texto(i.nombre))],
    ["proveedor_id", "proveedor_nombre", mapa(proveedores, (p) => texto(p.nombre))],
  ]

  const agregar = (archivo: string, filas: Row[]) => {
    const salida = filas.map((fila) => {
      const conNombres: Row = {}
      for (const [columnaId, columna, nombres] of legibles) {
        if (!(columnaId in fila) || columna in fila || columna in conNombres) continue
        conNombres[columna] = nombres.get(texto(fila[columnaId])) ?? ""
      }
      for (const [clave, valor] of Object.entries(fila)) {
        if (!OMITIR_SIEMPRE.includes(clave)) conNombres[clave] = valor
      }
      return conNombres
    })
    zip.addText(archivo, rowsToCsv(salida))
    escritos.push(archivo)
  }

  const ordenIds = ordenes.map((o) => String(o.id))
  agregar("ordenes.csv", ordenes)
  agregar("ordenes_repuestos.csv", await fetchByIds("repuestos_orden", "orden_id", ordenIds))
  agregar("ordenes_servicios.csv", await fetchByIds("servicios_orden", "orden_id", ordenIds))
  agregar("ordenes_checklist.csv", await fetchByIds("checklist_recepcion", "orden_id", ordenIds, CHECKLIST_COLUMNAS))
  agregar("presupuestos.csv", presupuestos)
  agregar("presupuestos_items.csv", await fetchByIds("items_cotizacion", "cotizacion_id", presupuestos.map((p) => String(p.id))))
  agregar("inventario.csv", inventario)
  agregar("proveedores.csv", proveedores)
  agregar("compras.csv", compras)
  agregar("compras_items.csv", await fetchByIds("items_orden_compra", "orden_compra_id", compras.map((c) => String(c.id))))
  for (const { archivo, tabla, columnas } of DEL_TALLER) {
    agregar(archivo, await fetchAllRows(tabla, columnas ?? "*", delTaller))
  }
  return escritos
}
