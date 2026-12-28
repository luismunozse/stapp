/**
 * Si falla una lectura, el Inicio mostraba $ 0 y "Todo en orden", y al administrador le quedaba
 * guardado dos minutos. Se arma la página de verdad: solo se reemplaza la base.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"

const { sesion, guardados, refresh } = vi.hoisted(() => ({
  sesion: { role: "ADMIN" },
  guardados: [] as unknown[],
  refresh: vi.fn(),
}))
const nada = vi.hoisted(() => () => null)

// Como la de Next: lo que la función tira no se guarda.
vi.mock("next/cache", () => ({
  unstable_cache: (fn: any) => async (...args: any[]) => {
    const r = await fn(...args)
    guardados.push(r)
    return r
  },
}))
vi.mock("next/navigation", () => ({ redirect: vi.fn(), useRouter: () => ({ refresh }), usePathname: () => "/dashboard", useSearchParams: () => new URLSearchParams() }))
vi.mock("@/lib/auth-utils", () => ({
  sesionConSucursalVigente: async () => ({ user: { id: "u1", organizationId: "org-1", role: sesion.role, sucursalId: null, name: "Ana" } }),
}))
vi.mock("@/lib/ordenes/alcance-lectura", async (original) => ({
  ...(await original<object>()),
  resolverAlcanceOrdenesDeSesion: async () => ({ tipo: "todas" }),
}))
vi.mock("@/components/onboarding/setup-checklist", () => ({ SetupChecklist: nada }))
vi.mock("@/components/dashboard/onboarding-panel", () => ({ OnboardingPanel: () => <p>cuenta nueva</p> }))
vi.mock("@/components/cotizacion-dolar", () => ({ DolarWidget: nada }))
vi.mock("@/components/whats-new-modal", () => ({ WhatsNewModal: nada }))
vi.mock("@/components/nps-survey", () => ({ NpsSurvey: nada }))
vi.mock("@/components/dashboard", async () => ({
  OrdenesRecientes: ({ ordenes }: any) => <p>recientes: {ordenes.length}</p>,
  DashboardCharts: ({ children }: any) => <div><p>gráficos</p>{children}</div>,
}))

import DashboardPage from "@/app/(dashboard)/dashboard/page"
import { montarSupabaseEnMemoria } from "../helpers/supabase-memoria"

const ahora = new Date().toISOString()
const orden = (id: string, extra = {}) => ({
  id, organization_id: "org-1", sucursal_id: "s1", tecnico_id: "u1", estado: "ENTREGADO", es_practica: false, es_reingreso: false,
  numero_orden: 1, codigo_orden: null, dispositivo: "Equipo", costo_final: 0, total_cobrado: 0, descuento_cobro: 0, estado_cobro: "PAGADO",
  fecha_ingreso: ahora, fecha_prometida: null, fecha_completado: null, created_at: ahora, clientes: { nombre: "Ana" }, ...extra,
})

async function abrir(role: string, conError: string[] = []) {
  sesion.role = role
  montarSupabaseEnMemoria(
    {
      organizations: [{ id: "org-1", moneda: "ARS", zona_horaria: null, onboarding_completed: true, pais: "AR" }],
      users: [{ id: "u1", organization_id: "org-1", nombre: "Ana", last_seen_version: null }],
      ordenes_servicio: [orden("a")],
      ventas: [{ id: "v", organization_id: "org-1", vendedor_id: "u1", estado: "COMPLETADA", total: 5000, created_at: ahora }],
      clientes: [{ id: "c", organization_id: "org-1", created_at: ahora }],
      inventario: [{ id: "i", organization_id: "org-1", deleted_at: null, bajo_stock: false }],
    },
    { errorDeLectura: Object.fromEntries(conError.map((t) => [t, { code: "57014", message: "timeout" }])) },
  )
  render(await DashboardPage())
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  guardados.length = 0
})

describe("Inicio del administrador", () => {
  it("sin fallas: muestra los ingresos, dice que está todo en orden y lo guarda", async () => {
    await abrir("ADMIN")
    expect(screen.getAllByText(/5\.000/).length).toBeGreaterThan(0)
    expect(screen.getByText(/Todo en orden/)).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(guardados).toHaveLength(1)
  })

  it("si fallan las ventas, no muestra ingresos en $ 0 y avisa", async () => {
    await abrir("ADMIN", ["ventas"])
    expect(screen.getByRole("alert")).toHaveTextContent(/los ingresos/)
    expect(screen.queryByText(/\$\s?0/)).not.toBeInTheDocument()
    expect(screen.queryByText("gráficos")).not.toBeInTheDocument()
    expect(screen.getByText("recientes: 1")).toBeInTheDocument()
  })

  it("si no pudo revisar el stock, no dice que está todo en orden", async () => {
    await abrir("ADMIN", ["inventario"])
    expect(screen.queryByText(/Todo en orden/)).not.toBeInTheDocument()
    expect(screen.getByRole("alert")).toHaveTextContent(/el stock bajo/)
  })

  it("si fallan las órdenes, no lo trata como una cuenta nueva ni dice que no hay órdenes", async () => {
    await abrir("ADMIN", ["ordenes_servicio"])
    expect(screen.queryByText("cuenta nueva")).not.toBeInTheDocument()
    expect(screen.queryByText(/recientes:/)).not.toBeInTheDocument()
    expect(screen.getByRole("alert")).toHaveTextContent(/las órdenes/)
  })

  it("una lectura con fallas no queda guardada", async () => {
    await abrir("ADMIN", ["ventas"])
    expect(guardados).toHaveLength(0)
  })

  it("Reintentar vuelve a leer", async () => {
    await abrir("ADMIN", ["ventas"])
    screen.getByRole("button", { name: "Reintentar" }).click()
    expect(refresh).toHaveBeenCalled()
  })
})

describe("Inicio del técnico y del vendedor", () => {
  it("técnico: si fallan sus órdenes, no dice 0 ni que no hay alertas", async () => {
    await abrir("TECNICO", ["ordenes_servicio"])
    expect(screen.queryByText("0")).not.toBeInTheDocument()
    expect(screen.queryByText("No hay alertas pendientes")).not.toBeInTheDocument()
    expect(screen.getByRole("alert")).toHaveTextContent(/tus órdenes/)
  })

  it("técnico: no se le avisa de lo que no ve", async () => {
    await abrir("TECNICO", ["ventas", "inventario"])
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(screen.getByText("No hay alertas pendientes")).toBeInTheDocument()
  })

  it("vendedor: si fallan sus ventas, no dice $ 0", async () => {
    await abrir("VENDEDOR", ["ventas"])
    expect(screen.queryByText(/\$\s?0/)).not.toBeInTheDocument()
    expect(screen.getByRole("alert")).toHaveTextContent(/tus ventas/)
  })
})
