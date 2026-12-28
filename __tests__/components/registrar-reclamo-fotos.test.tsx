import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("@/lib/image-compression", () => ({
  compressImageToBase64: vi.fn(async (f: File) => ({ base64: `b64-${f.name}`, mime: "image/jpeg", size: 1 })),
}))

import { RegistrarReclamoDialog } from "@/components/garantias/registrar-reclamo-dialog"
import { toast } from "sonner"

const foto = (n: string) => new File(["x"], n, { type: "image/jpeg" })

describe("registrar reclamo con fotos", () => {
  beforeEach(() => vi.clearAllMocks())

  it("sube las fotos después de crear el reclamo y avisa cuántas fallaron", async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url === "/api/garantias/reclamos") return new Response(JSON.stringify({ id: "r-1" }), { status: 201 })
      if (url === "/api/garantias/reclamos/r-1/fotos") {
        const n = fetchMock.mock.calls.filter(([u]) => u === url).length
        return new Response("{}", { status: n === 2 ? 500 : 201 })
      }
      return new Response("{}", { status: 404 })
    })
    vi.stubGlobal("fetch", fetchMock)
    const onRegistrado = vi.fn()
    render(
      <RegistrarReclamoDialog open onOpenChange={() => {}} origen="REPARACION" garantiaId="g1" onRegistrado={onRegistrado} />
    )
    fireEvent.click(screen.getByRole("radio", { name: /Volvió la misma falla/ }))
    fireEvent.change(screen.getByLabelText("¿Qué problema tiene?"), { target: { value: "No carga" } })
    fireEvent.change(screen.getByLabelText(/Fotos \(opcional, hasta 6\)/), {
      target: { files: [foto("a.jpg"), foto("b.jpg"), foto("c.jpg")] },
    })
    expect(screen.getByText(/3 fotos elegidas/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Registrar reclamo" }))

    await waitFor(() => expect(onRegistrado).toHaveBeenCalled())
    const subidas = fetchMock.mock.calls.filter(([u]) => u === "/api/garantias/reclamos/r-1/fotos")
    expect(subidas).toHaveLength(3)
    // El reclamo va primero; las fotos, después.
    expect(fetchMock.mock.calls[0][0]).toBe("/api/garantias/reclamos")
    expect(JSON.parse((subidas[0][1] as RequestInit).body as string)).toEqual({ data: "b64-a.jpg", mime: "image/jpeg" })
    expect(toast.error).toHaveBeenCalledWith("El reclamo quedó registrado, pero una foto no se subió.")
  })

  it("sin fotos no llama a la subida", async () => {
    const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify({ id: "r-1" }), { status: 201 }))
    vi.stubGlobal("fetch", fetchMock)
    const onRegistrado = vi.fn()
    render(
      <RegistrarReclamoDialog open onOpenChange={() => {}} origen="VENTA" garantiaId="gv1" onRegistrado={onRegistrado} />
    )
    fireEvent.click(screen.getByRole("radio", { name: /Falla nueva/ }))
    fireEvent.change(screen.getByLabelText("¿Qué problema tiene?"), { target: { value: "No enciende" } })
    fireEvent.click(screen.getByRole("button", { name: "Registrar reclamo" }))
    await waitFor(() => expect(onRegistrado).toHaveBeenCalled())
    // Las unidades de la venta (445) y el reclamo; ninguna foto.
    expect(fetchMock.mock.calls.map(([u]) => u)).toEqual(["/api/garantias/venta/gv1/unidades", "/api/garantias/reclamos"])
    expect(toast.error).not.toHaveBeenCalled()
  })
})
