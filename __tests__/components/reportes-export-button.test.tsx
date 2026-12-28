/** "Exportar > PDF" bajaba texto plano con extensión .pdf: el archivo no abría nunca. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { toast } from "sonner"
import { ExportButton } from "@/components/reportes-avanzados/export-button"

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

describe("Reportes: exportar", () => {
  let descarga = ""
  beforeEach(() => {
    vi.clearAllMocks()
    descarga = ""
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} }))
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      descarga = this.download
    })
  })
  afterEach(() => vi.restoreAllMocks())

  it("baja la planilla y no ofrece un PDF que no abre", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, blob: async () => new Blob(["a,b"]) }))
    vi.stubGlobal("fetch", fetchMock)
    render(<ExportButton reportType="rentabilidad" />)

    fireEvent.click(screen.getByRole("button", { name: "Exportar CSV" }))

    await waitFor(() => expect(descarga).toMatch(/^reporte-rentabilidad-.*\.csv$/))
    expect(screen.queryByText("PDF")).not.toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith("/api/export/reportes?type=rentabilidad")
  })

  it("si falla lo dice, en vez de no hacer nada", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 500 })))
    render(<ExportButton reportType="rentabilidad" />)

    fireEvent.click(screen.getByRole("button", { name: "Exportar CSV" }))

    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(descarga).toBe("")
  })
})
