/**
 * La fecha prometida no puede ser anterior a hoy, y "hoy" es el día del taller: con el de UTC,
 * desde las 21:00 de Argentina no se podía elegir el día en curso.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, act } from "@testing-library/react"
import { ModalProvider } from "@/contexts/modal-context"

const datePicker = vi.hoisted(() => ({ min: {} as Record<string, string | undefined> }))

vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "user-1", organizationId: "org-1" } } }),
}))
vi.mock("@/components/ui/date-picker", () => ({
  DatePicker: ({ id, min }: { id: string; min?: string }) => {
    datePicker.min[id] = min
    return null
  },
}))
vi.mock("@/hooks/use-tipos-dispositivo", () => ({
  useTiposDispositivo: () => ({
    tipos: [{ id: "tipo-1", codigo: "CELULAR", nombre: "Celular", config: { accesorios: [], problemasComunes: [], marcas: [], camposExtra: [] } }],
    loading: false,
    error: null,
    refetch: vi.fn(),
  }),
}))

/** El paso 1 completo: es la única forma de pasar al 2 sin manejar el buscador de clientes. */
const borrador = () =>
  JSON.stringify({
    version: 3,
    savedAt: Date.now(),
    data: {
      form: {
        clienteId: "cli-1", dispositivo: "iPhone 13", tipoDispositivo: "CELULAR", marca: "", color: "", imei: "",
        problemaReportado: "Pantalla rota", accesorios: "", codigoAccesoDispositivo: "", telefonoContacto: "",
        fechaPrometida: "", observaciones: "", notasInternas: "",
      },
      selectedClienteObj: { id: "cli-1", nombre: "Ana", telefono: "1122334455" },
      accesoriosSeleccionados: [], otroAccesorio: "", camposExtraValues: {}, metodoPagoSena: "EFECTIVO",
      selectedSectorId: "", selectedTecnicoId: "", selectedRecibidoPorId: "", checklistValores: {}, checklistNotas: "",
    },
  })

async function esperar() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000)
  })
}

describe("OrdenForm — fecha prometida", () => {
  beforeEach(() => {
    datePicker.min = {}
    vi.useFakeTimers()
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => [] })))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it("a las 22:00 todavía se puede prometer para hoy", async () => {
    vi.setSystemTime(new Date("2026-12-11T01:00:00.000Z")) // 22:00 del 10 en Argentina
    localStorage.setItem("draft:v3:orden-form:org-1:user-1:new", borrador())
    const { OrdenForm } = await import("@/components/ordenes/orden-form")
    render(
      <ModalProvider>
        <OrdenForm onClose={vi.fn()} onSuccess={vi.fn()} />
      </ModalProvider>
    )
    await esperar()
    fireEvent.click(screen.getByRole("button", { name: "Agregar detalles" }))
    await esperar()

    expect(datePicker.min.fechaPrometida).toBe("2026-12-10")
  })
})
