import { supabaseAdmin } from "@/lib/supabase"

export type TipoEjemplo = "orden" | "producto" | "cliente"

export interface ResultadoLimpieza {
  eliminados: { ordenes: number; productos: number; clientes: number }
  /** Lo que venía de la siembra y no se borró, con el porqué. */
  conservados: { tipo: TipoEjemplo; nombre: string; motivo: string }[]
}

interface IdsGuardados {
  ordenes?: string[]
  inventario?: string[]
  clientes?: string[]
}

interface Orden {
  id: string
  numero_orden: number
  problema_reportado: string | null
  observaciones: string | null
}
interface Producto {
  id: string
  codigo: string | null
  nombre: string
  descripcion: string | null
}
interface Cliente {
  id: string
  nombre: string
  telefono: string | null
  email: string | null
}

// Marcas exactas que deja app/api/onboarding/seed-demo-data. Esa siembra no
// guardaba qué filas creaba: para las cuentas viejas es la única forma de
// reconocerlas. Si se cambia un texto allá, los viejos tienen que seguir acá.
const OBSERVACION_DEMO = "[demo] Orden de ejemplo cargada automáticamente."
const PROBLEMAS_DEMO = [
  "[demo] No carga la batería. Cliente reporta que se apaga al desconectar el cable.",
  "[demo] Notebook lenta, pide cambio de disco a SSD.",
]
const PRODUCTOS_DEMO = new Map([
  ["DEMO-CAR-IPH-L", "[demo] Cargador USB-A a Lightning 1m"],
  ["DEMO-VID-IPH12", "[demo] Vidrio templado 9H full glue"],
  ["DEMO-BAT-IPH11", "[demo] Batería de reemplazo 3110mAh"],
  ["DEMO-HDMI-2M", "[demo] Cable HDMI 4K 2 metros"],
  ["DEMO-MOUSE-USB", "[demo] Mouse óptico USB 1000dpi"],
])
const CLIENTES_DEMO = new Map([
  ["1155001234", { nombre: "Juan Pérez", email: "juan.perez@ejemplo.com" }],
  ["1155005678", { nombre: "Laura Gómez", email: "laura.gomez@ejemplo.com" }],
  ["1155009012", { nombre: "Servicio Express SRL", email: "contacto@servicioexpress.com.ar" }],
])

// Lo que carga lib/onboarding/sample-data. No lleva "[demo]", así que solo vale
// junto con el id que esa siembra sí guarda.
const PROBLEMAS_MUESTRA = [
  "Pantalla rota por caída. No enciende correctamente.",
  "Batería se descarga muy rápido. No dura más de 2 horas.",
]
const PRODUCTOS_MUESTRA = new Map([
  ["PAN-IP13", "Pantalla OLED original compatible"],
  ["BAT-SAM-S21", "Batería de reemplazo 4000mAh"],
  ["CAR-USB-C", "Cargador rápido 25W"],
  ["FLEX-IP12", "Cable flex puerto de carga Lightning"],
  ["TEC-NOT-HP", "Teclado español para HP Pavilion"],
])
const CLIENTES_MUESTRA = new Map([
  ["1155001234", "Juan Pérez"],
  ["1155005678", "María García"],
  ["1155009012", "Carlos Rodríguez"],
])

const CAMBIADO = "lo cambiaste"

// Referencias que se perderían con la fila, o que quedarían apuntando a nada.
const USOS_ORDEN: [string, string][] = [
  ["cobros_orden", "orden_id"],
  ["cuotas_cobro", "orden_id"],
  ["pagos_informados", "orden_id"],
  ["facturas", "orden_id"],
  ["notas_credito", "orden_id"],
  ["cotizaciones", "orden_id"],
  ["garantias", "orden_id"],
]
const USOS_PRODUCTO: [string, string][] = [
  ["repuestos_orden", "inventario_id"],
  ["items_venta", "inventario_id"],
  ["items_devolucion", "inventario_id"],
  ["items_nota_credito", "inventario_id"],
  ["items_cotizacion", "inventario_id"],
  ["items_orden_compra", "inventario_id"],
  ["reclamos_proveedor", "inventario_id"],
  ["catalogo_items", "inventario_id"],
  ["inventario_kit_items", "componente_id"],
  ["inventario_kit_items", "kit_id"],
]
const USOS_CLIENTE: [string, string][] = [
  ["ordenes_servicio", "cliente_id"],
  ["recepciones", "cliente_id"],
  ["cuenta_corriente", "cliente_id"],
  ["ventas", "cliente_id"],
  ["cotizaciones", "cliente_id"],
  ["turnos", "cliente_id"],
  ["vehiculos", "cliente_id"],
]

async function leer<T>(consulta: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const { data, error } = await consulta
  if (error) throw new Error(`borrarEjemplos: ${error.message}`)
  return (data ?? []) as T[]
}

/** true si alguna tabla apunta a la fila. Si no se pudo leer, falla: ante la duda no se borra. */
async function estaEnUso(usos: [string, string][], id: string): Promise<boolean> {
  const cuentas = await Promise.all(
    usos.map(([tabla, columna]) =>
      supabaseAdmin.from(tabla).select("id", { count: "exact", head: true }).eq(columna, id)
    )
  )
  const fallo = cuentas.find((r) => r.error)
  if (fallo?.error) throw new Error(`borrarEjemplos: ${fallo.error.message}`)
  return cuentas.some((r) => (r.count ?? 0) > 0)
}

/** false si la base la frenó porque otra fila la usa. */
async function borrarFila(tabla: string, id: string, organizationId: string): Promise<boolean> {
  const { error } = await supabaseAdmin.from(tabla).delete().eq("id", id).eq("organization_id", organizationId)
  if (!error) return true
  if (error.code === "23503") return false
  throw new Error(`borrarEjemplos: ${error.message}`)
}

/**
 * Borra lo que cargó la siembra de ejemplo y nada más. Lo que el taller ya usó
 * de verdad (una orden cobrada, un producto vendido) o modificó, queda y se
 * informa. Si algo falla lanza un error y el cartel sigue, para poder reintentar.
 */
export async function borrarEjemplos(organizationId: string): Promise<ResultadoLimpieza> {
  const resultado: ResultadoLimpieza = {
    eliminados: { ordenes: 0, productos: 0, clientes: 0 },
    conservados: [],
  }

  const [org, progreso] = await Promise.all([
    supabaseAdmin.from("organizations").select("has_sample_data").eq("id", organizationId).maybeSingle(),
    supabaseAdmin
      .from("onboarding_progress")
      .select("sample_entity_ids")
      .eq("organization_id", organizationId)
      .maybeSingle(),
  ])
  if (org.error) throw new Error(`borrarEjemplos: ${org.error.message}`)
  if (progreso.error) throw new Error(`borrarEjemplos: ${progreso.error.message}`)
  if (!org.data?.has_sample_data) return resultado

  const ids = (progreso.data?.sample_entity_ids ?? {}) as IdsGuardados

  /** Las filas con la marca, más las que la siembra anotó. Siempre de esta organización. */
  const buscar = async <T extends { id: string }>(
    tabla: string,
    columnas: string,
    marca: string,
    valores: string[],
    anotados: string[] = []
  ): Promise<T[]> => {
    const consulta = () => supabaseAdmin.from(tabla).select(columnas).eq("organization_id", organizationId)
    const [marcadas, guardadas] = await Promise.all([
      leer<T>(consulta().in(marca, valores)),
      anotados.length ? leer<T>(consulta().in("id", anotados)) : [],
    ])
    return [...new Map([...marcadas, ...guardadas].map((f) => [f.id, f])).values()]
  }

  const [ordenes, productos, clientes] = await Promise.all([
    buscar<Orden>(
      "ordenes_servicio",
      "id, numero_orden, problema_reportado, observaciones",
      "problema_reportado",
      PROBLEMAS_DEMO,
      ids.ordenes
    ),
    buscar<Producto>("inventario", "id, codigo, nombre, descripcion", "codigo", [...PRODUCTOS_DEMO.keys()], ids.inventario),
    buscar<Cliente>("clientes", "id, nombre, telefono, email", "telefono", [...CLIENTES_DEMO.keys()], ids.clientes),
  ])

  const ordenIntacta = (o: Orden) =>
    (o.observaciones === OBSERVACION_DEMO && PROBLEMAS_DEMO.includes(o.problema_reportado ?? "")) ||
    (!!ids.ordenes?.includes(o.id) && PROBLEMAS_MUESTRA.includes(o.problema_reportado ?? ""))
  const productoIntacto = (p: Producto) =>
    (!!p.descripcion && PRODUCTOS_DEMO.get(p.codigo ?? "") === p.descripcion) ||
    (!!ids.inventario?.includes(p.id) && !!p.descripcion && PRODUCTOS_MUESTRA.get(p.codigo ?? "") === p.descripcion)
  const clienteIntacto = (c: Cliente) => {
    const demo = CLIENTES_DEMO.get(c.telefono ?? "")
    return (
      (demo?.nombre === c.nombre && demo.email === c.email) ||
      (!!ids.clientes?.includes(c.id) && CLIENTES_MUESTRA.get(c.telefono ?? "") === c.nombre)
    )
  }

  const conservar = (tipo: TipoEjemplo, nombre: string, motivo: string) =>
    resultado.conservados.push({ tipo, nombre, motivo })

  // Primero las órdenes: recién sin ellas quedan sueltos sus productos y clientes.
  const productosDemo = new Set(productos.filter(productoIntacto).map((p) => p.id))
  for (const o of ordenes) {
    const nombre = `Orden #${o.numero_orden}`
    if (!ordenIntacta(o)) {
      if (ids.ordenes?.includes(o.id)) conservar("orden", nombre, CAMBIADO)
      continue
    }
    const repuestos = await leer<{ inventario_id: string | null }>(
      supabaseAdmin.from("repuestos_orden").select("inventario_id").eq("orden_id", o.id)
    )
    const repuestoPropio = repuestos.some((r) => r.inventario_id && !productosDemo.has(r.inventario_id))
    const borrada =
      !repuestoPropio &&
      !(await estaEnUso(USOS_ORDEN, o.id)) &&
      (await borrarFila("ordenes_servicio", o.id, organizationId))
    if (borrada) resultado.eliminados.ordenes++
    else conservar("orden", nombre, "ya tiene cobros, comprobantes, garantía o repuestos tuyos")
  }

  for (const p of productos) {
    if (!productoIntacto(p)) {
      if (ids.inventario?.includes(p.id)) conservar("producto", p.nombre, CAMBIADO)
      continue
    }
    if (!(await estaEnUso(USOS_PRODUCTO, p.id)) && (await borrarFila("inventario", p.id, organizationId)))
      resultado.eliminados.productos++
    else conservar("producto", p.nombre, "ya lo usaste en ventas, órdenes, compras o el catálogo")
  }

  for (const c of clientes) {
    if (!clienteIntacto(c)) {
      if (ids.clientes?.includes(c.id)) conservar("cliente", c.nombre, CAMBIADO)
      continue
    }
    if (!(await estaEnUso(USOS_CLIENTE, c.id)) && (await borrarFila("clientes", c.id, organizationId)))
      resultado.eliminados.clientes++
    else conservar("cliente", c.nombre, "ya tiene órdenes, ventas o turnos")
  }

  const [marcaOrg, marcaProgreso] = await Promise.all([
    supabaseAdmin.from("organizations").update({ has_sample_data: false }).eq("id", organizationId),
    supabaseAdmin
      .from("onboarding_progress")
      .update({ sample_data_loaded: false, sample_entity_ids: {} })
      .eq("organization_id", organizationId),
  ])
  const fallo = marcaOrg.error ?? marcaProgreso.error
  if (fallo) throw new Error(`borrarEjemplos: ${fallo.message}`)

  return resultado
}

const contar = (n: number, uno: string, varios: string) => (n ? [`${n} ${n === 1 ? uno : varios}`] : [])

/** Lo que pasó, en una o dos frases para mostrar tal cual. */
export function resumenLimpieza({ eliminados, conservados }: ResultadoLimpieza): string {
  const partes = [
    ...contar(eliminados.ordenes, "orden", "órdenes"),
    ...contar(eliminados.productos, "producto", "productos"),
    ...contar(eliminados.clientes, "cliente", "clientes"),
  ]
  const frases: string[] = []
  if (partes.length) {
    const lista = partes.length > 1 ? `${partes.slice(0, -1).join(", ")} y ${partes.at(-1)}` : partes[0]
    frases.push(`Borramos ${lista} de ejemplo.`)
  }
  if (conservados.length) {
    const nombres = conservados.map((c) => c.nombre).join(", ")
    frases.push(
      conservados.length === 1
        ? `Quedó ${nombres} porque ya lo usaste o lo cambiaste. Si no lo querés, borralo a mano.`
        : `Quedaron ${conservados.length} porque ya los usaste o los cambiaste: ${nombres}. Si no los querés, borralos a mano.`
    )
  }
  return frases.join(" ") || "No había datos de ejemplo para borrar."
}
