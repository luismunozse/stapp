// @vitest-environment node
/**
 * Órdenes, la ficha del cliente, la recepción múltiple, Importaciones y la configuración
 * leen la suscripción solo para mostrar una función. Si no se puede leer, abren igual y
 * la función queda a la vista: si no corresponde al plan, la frena la API al usarla.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { supabaseAdmin } from "@/lib/supabase"

vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => ({ user: { id: "u", role: "ADMIN", organizationId: "org-1" } })) }))
vi.mock("next/navigation", () => ({ redirect: (a: string) => { throw new Error(`redirect ${a}`) } }))
vi.mock("@/lib/terminologia-server", () => ({ getTerminologia: vi.fn(async () => ({})) }))
vi.mock("@/components/ordenes/ordenes-list", () => ({ OrdenesList: () => null }))
vi.mock("@/components/clientes/detalle/cliente-detalle", () => ({ ClienteDetalle: () => null }))
vi.mock("@/components/ordenes/recepcion-form", () => ({ RecepcionForm: () => null }))
vi.mock("@/components/ordenes/recepcion-detail", () => ({ RecepcionDetail: () => null }))

import OrdenesPage from "@/app/(dashboard)/ordenes/page"
import ClientePage from "@/app/(dashboard)/clientes/[id]/page"
import RecepcionPage from "@/app/(dashboard)/ordenes/recepcion/page"
import RecepcionDetallePage from "@/app/(dashboard)/ordenes/recepcion/[id]/page"
import ImportacionesPage from "@/app/(dashboard)/configuracion/importaciones/page"
import { FeatureLockedView } from "@/components/billing/feature-locked-view"

function suscripcion(respuesta: { data: unknown; error: unknown }) {
  vi.mocked(supabaseAdmin.from).mockImplementation((() => {
    const cadena: any = { single: async () => respuesta, maybeSingle: async () => respuesta }
    for (const m of ["select", "eq", "is", "limit", "order"]) cadena[m] = () => cadena
    return cadena
  }) as any)
}
/** Busca un componente en lo que devuelve la página, sin dibujarla. */
function contiene(nodo: any, tipo: unknown): boolean {
  if (!nodo || typeof nodo !== "object") return false
  if (Array.isArray(nodo)) return nodo.some((n) => contiene(n, tipo))
  return nodo.type === tipo || contiene(nodo.props?.children, tipo)
}
const params = Promise.resolve({ id: "x" })

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {})
})

describe("si no se puede leer la suscripción", () => {
  beforeEach(() => suscripcion({ data: null, error: { code: "57014", message: "timeout" } }))

  it("Órdenes y la ficha del cliente abren igual", async () => {
    const ordenes: any = await OrdenesPage()
    expect(ordenes.props.children.props.canRecepcionMultiple).toBe(true)
    const cliente: any = await ClientePage({ params })
    expect(cliente.props.canReparacionesExpress).toBe(true)
  })

  it("no ofrece mejorar el plan a quien quizás ya lo tiene", async () => {
    for (const pagina of [await RecepcionPage(), await RecepcionDetallePage({ params }), await ImportacionesPage()]) {
      expect(contiene(pagina, FeatureLockedView)).toBe(false)
    }
  })
})

it("sin suscripción de verdad, sigue bloqueado", async () => {
  suscripcion({ data: null, error: { code: "PGRST116", message: "0 rows" } })
  const ordenes: any = await OrdenesPage()
  expect(ordenes.props.children.props.canRecepcionMultiple).toBe(false)
  expect(contiene(await ImportacionesPage(), FeatureLockedView)).toBe(true)
})
