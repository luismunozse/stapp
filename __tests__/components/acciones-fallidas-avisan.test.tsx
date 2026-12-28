/**
 * Acciones que el servidor rechazaba (sin permiso, con referencias, error) y la pantalla
 * seguía como si se hubieran hecho.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { Suspense, type ReactNode } from "react"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { SWRConfig } from "swr"

const { toastError, toastSuccess, showError, push } = vi.hoisted(() => ({
  toastError: vi.fn(), toastSuccess: vi.fn(), showError: vi.fn(), push: vi.fn(),
}))
vi.mock("sonner", () => ({ toast: { error: toastError, success: toastSuccess } }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
}))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role: "ADMIN" } }, status: "authenticated" }) }))
vi.mock("@/contexts/currency-context", () => ({
  useTerminologia: () => (k: string) => k,
  useCurrency: () => ({
    formatPrice: (n: number) => `$${n}`, formatDate: (d: string) => d, formatDateTime: (d: string) => d,
    timezone: "America/Argentina/Buenos_Aires", pais: "AR", rubro: "CELULARES",
  }),
}))
vi.mock("@/contexts/modal-context", () => ({
  useModal: () => ({ confirm: vi.fn().mockResolvedValue(true), showError, showSuccess: vi.fn() }),
}))
vi.mock("@/hooks/use-tipos-dispositivo", () => ({ useTiposDispositivo: () => ({ tipos: [] }) }))
vi.mock("@/components/ui/page-shell", () => ({ PageShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }))
vi.mock("@/components/inventario/barcode-scanner", () => ({
  BarcodeScanner: ({ onResult }: { onResult: (r: unknown) => void }) => (
    <button type="button" onClick={() => onResult({ found: true, code: "779", item: { id: "inv-1" } })}>escanear</button>
  ),
}))

import ConteoDetailPage from "@/app/(dashboard)/inventario/conteos/[id]/page"
import CategoriasGastoPage from "@/app/(dashboard)/configuracion/categorias-gasto/page"
import WebhooksPage from "@/app/(dashboard)/configuracion/webhooks/page"
import { ProveedoresList } from "@/components/proveedores/proveedores-list"
import { ProveedorDetail } from "@/components/proveedores/proveedor-detail"
import { ProveedorContactosTab } from "@/components/proveedores/proveedor-contactos-tab"
import { ProveedorAdjuntosTab } from "@/components/proveedores/proveedor-adjuntos-tab"
import { ProveedorCatalogoTab } from "@/components/proveedores/proveedor-catalogo-tab"
import { ProveedorForm } from "@/components/proveedores/proveedor-form"
import { GaleriaImagenes } from "@/components/inventario/galeria-imagenes"
import { SucursalSwitcher } from "@/components/layout/sucursal-switcher"
import { TemplateEditor } from "@/components/checklist/template-editor"
import { TiposDispositivoEditor } from "@/components/configuracion/tipos-dispositivo-editor"
import { KioskConfigView } from "@/components/kiosco/kiosk-config-view"
import { WhatsAppSetup } from "@/components/configuracion/whatsapp-setup"
import { VocabularioForm } from "@/components/configuracion/vocabulario-form"
import { TicketDetail } from "@/components/soporte/ticket-detail"
import { LeadDetailDialog } from "@/components/leads/lead-detail-dialog"

const FALLO = "No tenés permiso para hacer esto"
const respuesta = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response

let escrituras: string[]
/** Las lecturas contestan según `lecturas` (prefijo de la URL); toda escritura falla. */
function servidor(lecturas: Record<string, unknown>, fallo: { status: number; body: unknown } | "sin-red" = { status: 403, body: { error: FALLO } }) {
  escrituras = []
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url)
    if (init?.method) {
      escrituras.push(`${init.method} ${u}`)
      if (fallo === "sin-red") throw new TypeError("Failed to fetch")
      return respuesta(fallo.status, fallo.body)
    }
    const clave = Object.keys(lecturas).filter((k) => u.startsWith(k)).sort((a, b) => b.length - a.length)[0]
    return respuesta(200, clave ? lecturas[clave] : [])
  }))
}

async function mostrar(ui: ReactNode) {
  await act(async () => {
    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}>
        <Suspense fallback={null}>{ui}</Suspense>
      </SWRConfig>
    )
  })
}
const tocar = async (el: HTMLElement) => act(async () => { fireEvent.click(el) })

let errores: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  vi.clearAllMocks()
  Element.prototype.scrollIntoView = vi.fn()
  errores = vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => {
  errores.mockRestore()
  vi.unstubAllGlobals()
})

describe("conteo de inventario", () => {
  const item = {
    id: "ci-1", stockSistema: 5, stockContado: 1, diferencia: -4, observaciones: null, contadoAt: null,
    inventario: { id: "inv-1", codigo: "CAB-1", nombre: "Cable USB", categoria: "Cables", barcode: "779", imagenUrl: null, ubicacion: null },
  }
  const conteo = {
    id: "c1", nombre: "Diciembre", estado: "EN_PROGRESO", depositoId: null, depositoNombre: null, tipo: "TOTAL", aplicarAjustes: true,
    totalItems: 1, itemsContados: 1, itemsDiferencia: 0, itemsAjustados: 0, iniciadoAt: "2026-12-09T12:00:00Z", finalizadoAt: null, notas: null,
  }
  const abrir = async (enPantalla: unknown[]) => {
    servidor({ "/api/conteos/c1": conteo, "/api/conteos/c1/items": { data: enPantalla }, "/api/conteos/c1/items?inventarioId": { data: [item] } })
    await mostrar(<ConteoDetailPage params={Promise.resolve({ id: "c1" })} />)
  }

  it("la cantidad que no se guardó se avisa", async () => {
    await abrir([item])
    const casillero = await screen.findByRole("spinbutton")
    fireEvent.change(casillero, { target: { value: "8" } })
    await act(async () => { fireEvent.blur(casillero) })
    expect(toastError).toHaveBeenCalledWith("No se guardó la cantidad de Cable USB", { description: FALLO })
  })

  it("al escanear no confirma una cantidad que no se guardó", async () => {
    await abrir([])
    await tocar(await screen.findByRole("button", { name: "escanear" }))
    await waitFor(() => expect(toastError).toHaveBeenCalled())
    expect(toastSuccess).not.toHaveBeenCalled()
  })
})

describe("proveedores", () => {
  const proveedor = { id: "p1", nombre: "Repuestos Sur", activo: true, tags: [], logoUrl: "https://x/l.png", createdAt: "2026-01-01", updatedAt: "2026-01-01" }
  const lecturas = { "/api/proveedores/p1": proveedor, "/api/proveedores/p1/stats": { productosCount: 0, ordenesCount: 0 }, "/api/inventario": { data: [] }, "/api/ordenes-compra": { data: [] }, "/api/proveedores/p1/comparativa": { items: [] } }

  it("eliminar sin permiso avisa y no vuelve al listado", async () => {
    servidor(lecturas)
    await mostrar(<ProveedorDetail proveedorId="p1" />)
    await tocar(await screen.findByRole("button", { name: /Eliminar/ }))
    expect(escrituras).toEqual(["DELETE /api/proveedores/p1"])
    expect(toastError).toHaveBeenCalledWith(FALLO)
    expect(push).not.toHaveBeenCalled()
  })

  it("si el servidor encuentra productos u órdenes, dice cuántos", async () => {
    servidor(lecturas, { status: 409, body: { error: "El proveedor tiene referencias", productos: 3, ordenes: 2 } })
    await mostrar(<ProveedorDetail proveedorId="p1" />)
    await tocar(await screen.findByRole("button", { name: /Eliminar/ }))
    expect(toastError).toHaveBeenCalledWith(
      expect.stringContaining("No se eliminó"),
      { description: expect.stringContaining("Productos: 3. Órdenes de compra: 2.") }
    )
  })

  it("archivar, desde el detalle y desde el listado", async () => {
    servidor(lecturas)
    await mostrar(<ProveedorDetail proveedorId="p1" />)
    await tocar(await screen.findByRole("button", { name: "Archivar" }))
    expect(toastError).toHaveBeenCalledTimes(1)

    document.body.innerHTML = ""
    servidor({ "/api/proveedores": [proveedor], "/api/proveedores/stats": {} }, "sin-red")
    await mostrar(<ProveedoresList />)
    await tocar(await screen.findByRole("button", { name: "Archivar" }))
    expect(toastError).toHaveBeenCalledTimes(2)
    expect(toastError).toHaveBeenLastCalledWith(expect.stringContaining("No pudimos conectarnos"))
  })

  it("contactos: borrar y marcar principal", async () => {
    servidor({ "/api/proveedores/p1/contactos": [{ id: "k1", nombre: "Beto", cargo: null, telefono: null, whatsapp: null, email: null, notas: null, principal: false }] })
    await mostrar(<ProveedorContactosTab proveedorId="p1" />)
    await tocar(await screen.findByRole("button", { name: "Eliminar contacto" }))
    await tocar(screen.getByTitle("Marcar principal"))
    expect(escrituras).toHaveLength(2)
    expect(toastError.mock.calls).toEqual([[FALLO], [FALLO]])
  })

  it("adjuntos: borrar", async () => {
    servidor({ "/api/proveedores/p1/adjuntos": [{ id: "a1", nombre: "Lista", descripcion: null, fileUrl: "https://x/a.pdf", filePath: "a", mime: "application/pdf", sizeBytes: 10, createdAt: "2026-01-01" }] })
    await mostrar(<ProveedorAdjuntosTab proveedorId="p1" />)
    await tocar(await screen.findByTitle("Eliminar"))
    expect(toastError).toHaveBeenCalledWith(FALLO)
  })

  it("catálogo: borrar", async () => {
    servidor({
      "/api/proveedores/p1/catalogo": {
        items: [{ id: "i1", codigoProveedor: null, nombre: "Módulo", descripcion: null, precioReferencia: 1, moneda: "ARS", unidad: null, notas: null, precioActualizadoAt: null, inventarioId: null, inventario: null }],
        canViewCost: true,
      },
    })
    await mostrar(<ProveedorCatalogoTab proveedorId="p1" />)
    await tocar(await screen.findByRole("button", { name: "Eliminar producto" }))
    expect(toastError).toHaveBeenCalledWith(FALLO)
  })

  it("logo: quitar", async () => {
    servidor({})
    await mostrar(<ProveedorForm proveedor={proveedor} onClose={vi.fn()} onSuccess={vi.fn()} />)
    await tocar(screen.getByRole("button", { name: "Quitar" }))
    expect(toastError).toHaveBeenCalledWith(FALLO)
  })
})

describe("categorías de gasto", () => {
  it("borrar y desactivar", async () => {
    servidor({ "/api/categorias-gasto": { categorias: [{ id: "g1", nombre: "Alquiler", tipo: "FIJO", afectaRentabilidad: true, color: null, icono: null, activo: true }] } })
    await mostrar(<CategoriasGastoPage />)
    await tocar(await screen.findByRole("switch"))
    expect(toastError).toHaveBeenCalledTimes(1)
    await tocar(screen.getByRole("button", { name: "Eliminar categoría" }))
    await tocar(screen.getByRole("button", { name: "Eliminar" }))
    expect(escrituras).toEqual(["PATCH /api/categorias-gasto/g1", "DELETE /api/categorias-gasto/g1"])
    expect(toastError).toHaveBeenCalledTimes(2)
    // El diálogo sigue abierto: no se dio por borrada.
    expect(screen.getByRole("button", { name: "Eliminar" })).toBeInTheDocument()
  })
})

describe("galería de un artículo", () => {
  const imagen = (id: string, orden: number, esPrincipal: boolean) => ({ id, url: `https://x/${id}.png`, path: id, orden, esPrincipal, alt: null, createdAt: "2026-01-01" })

  it.each([["Marcar como principal", 0], ["Mover abajo", 0], ["Eliminar", 0]])("%s", async (titulo, indice) => {
    servidor({ "/api/inventario/inv-1/imagenes": { data: [imagen("a", 0, true), imagen("b", 1, false)] } })
    await mostrar(<GaleriaImagenes open onOpenChange={vi.fn()} inventarioId="inv-1" inventarioNombre="Cable" />)
    await tocar((await screen.findAllByTitle(titulo))[indice])
    expect(await screen.findByText(FALLO)).toBeInTheDocument()
  })
})

it("cambiar de sucursal", async () => {
  servidor({ "/api/sucursales": { data: [{ id: "s1", nombre: "Centro", principal: true }, { id: "s2", nombre: "Norte", principal: false }] } })
  await mostrar(<SucursalSwitcher />)
  await tocar(await screen.findByRole("button"))
  await tocar(await screen.findByText("Norte"))
  await waitFor(() => expect(toastError).toHaveBeenCalledWith("No se pudo cambiar de sucursal", expect.anything()))
})

describe("configuración", () => {
  it("webhooks: desactivar y archivar", async () => {
    servidor({ "/api/webhooks": { data: [{ id: "w1", name: "ERP", url: "https://erp.test", events: [], headers: null, activo: true, consecutiveFailures: 0, lastSuccessAt: null, lastFailureAt: null, createdAt: "2026-01-01" }] } })
    await mostrar(<WebhooksPage />)
    await tocar(await screen.findByRole("switch"))
    expect(toastError).toHaveBeenCalledWith(FALLO)
    await tocar(await screen.findByTitle("Archivar"))
    await tocar(screen.getByRole("button", { name: /^(Archivar|Eliminar)$/ }))
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(2))
  })

  it("plantilla de checklist: si el orden no se guardó, vuelve al anterior", async () => {
    const it_ = (id: string, label: string, orden: number) => ({ id, label, tipo: "BOOLEAN", categoria: "OTRO", opciones: null, orden, requerido: false })
    servidor({ "/api/checklist-templates": [{ id: "t1", nombre: "Celulares", activo: true, items: [it_("a", "Pantalla", 0), it_("b", "Batería", 1)] }] })
    await mostrar(<TemplateEditor />)
    if (screen.queryAllByRole("button", { name: "Bajar ítem" }).length === 0) await tocar(await screen.findByText("Celulares"))
    await tocar((await screen.findAllByRole("button", { name: "Bajar ítem" }))[0])
    await waitFor(() => expect(showError).toHaveBeenCalledWith(FALLO))
    const pantalla = screen.getByText("Pantalla")
    expect(pantalla.compareDocumentPosition(screen.getByText("Batería")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it("tipos de equipo: si el orden no se guardó, vuelve al anterior", async () => {
    const tipo = (id: string, nombre: string, orden: number) => ({ id, codigo: id, nombre, prefijoOrden: id, activo: true, esBase: false, orden, config: {} })
    servidor({ "/api/tipos-dispositivo": [tipo("CEL", "Celular", 0), tipo("TAB", "Tablet", 1)] })
    await mostrar(<TiposDispositivoEditor />)
    await tocar((await screen.findAllByRole("button", { name: "Bajar tipo" }))[0])
    await waitFor(() => expect(showError).toHaveBeenCalledWith(FALLO))
    expect(screen.getByText("Celular").compareDocumentPosition(screen.getByText("Tablet")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it("tipos de equipo: desactivar y eliminar sin conexión", async () => {
    servidor({ "/api/tipos-dispositivo": [{ id: "CEL", codigo: "CEL", nombre: "Celular", prefijoOrden: "CEL", activo: true, esBase: false, orden: 0, config: {} }] }, "sin-red")
    await mostrar(<TiposDispositivoEditor />)
    await tocar(await screen.findByTitle("Desactivar"))
    await tocar(screen.getByTitle("Eliminar tipo"))
    await waitFor(() => expect(showError).toHaveBeenCalledTimes(2))
  })

  it("pantalla de turnos: desactivar y eliminar", async () => {
    servidor({ "/api/kiosco": [{ id: "k1", token: "t", name: "Mostrador", config: {}, activo: true, created_at: "2026-01-01" }] })
    await mostrar(<KioskConfigView />)
    await tocar(await screen.findByRole("switch", { name: "Desactivar" }))
    await tocar(screen.getByTitle("Eliminar"))
    await waitFor(() => expect(showError.mock.calls).toEqual([[FALLO], [FALLO]]))
  })

  it("WhatsApp que no se pudo desconectar sigue figurando conectado", async () => {
    servidor({ "/api/whatsapp/config": { isVerified: true, connectionState: "open" } })
    await mostrar(<WhatsAppSetup />)
    await tocar(await screen.findByRole("button", { name: "Desconectar" }))
    expect(await screen.findByText(FALLO)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Desconectar" })).toBeInTheDocument()
  })

  it("vocabulario: sin conexión no queda en 'Guardando…'", async () => {
    servidor({ "/api/configuracion": {} }, "sin-red")
    await mostrar(<VocabularioForm />)
    await tocar(screen.getByRole("button", { name: "Guardar" }))
    expect(await screen.findByText(/No pudimos conectarnos/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Guardar" })).toBeEnabled()
  })
})

it("mensaje de soporte: avisa y conserva lo escrito", async () => {
  servidor({ "/api/soporte/t1": { id: "t1", tipo: "CONSULTA", prioridad: "MEDIA", asunto: "Duda", descripcion: "x", estado: "ABIERTO", createdAt: "2026-01-01", updatedAt: "2026-01-01", usuario: null, mensajes: [], adjuntos: [] } })
  await mostrar(<TicketDetail ticketId="t1" />)
  const texto = await screen.findByPlaceholderText(/Escribí tu mensaje/)
  fireEvent.change(texto, { target: { value: "Hola" } })
  await tocar(screen.getByRole("button", { name: "Enviar mensaje" }))
  expect(toastError).toHaveBeenCalledWith(FALLO)
  expect(texto).toHaveValue("Hola")
})

it("contacto comercial: guardar cambios", async () => {
  servidor({ "/api/leads": { conversacion: null, mensajes: [] } })
  const onClose = vi.fn()
  const lead = { id: "l1", nombre: "Ana", estado: "NUEVO", notas: "", created_at: "2026-01-01" }
  await mostrar(<LeadDetailDialog lead={lead as never} isOpen onClose={onClose} onUpdate={vi.fn()} />)
  await tocar(screen.getByRole("button", { name: "Guardar cambios" }))
  expect(toastError).toHaveBeenCalledWith(FALLO)
  expect(onClose).not.toHaveBeenCalled()
})
