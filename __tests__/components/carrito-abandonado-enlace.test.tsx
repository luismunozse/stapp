// @vitest-environment jsdom
/**
 * El mensaje para recuperar un carrito armaba el enlace con el subdominio del panel
 * (taller.stapp.com.ar/catalogo/…), y ahí el catálogo pide iniciar sesión: el cliente terminaba en
 * el login. Tiene que ir la dirección pública, la misma que se comparte desde "Mi tienda".
 */
import { afterEach, describe, expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, organizationName: "Taller", pais: "AR" }),
}))

import { CatalogoCarritosAbandonadosTab } from "@/components/catalogo/catalogo-carritos-abandonados-tab"

const PUBLICA = "https://stapp.com.ar/catalogo/mi-taller"
const CARRITO = {
  id: 1, catalogo_slug: "nombre-viejo", cliente_nombre: "Ana", cliente_telefono: "3517734676", cliente_email: null,
  items: [{ itemId: "i1", nombre: "Funda", cantidad: 1, precioUnitario: 100 }], total_estimado: 100, cupon_codigo: null,
  created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", recovered_at: null, contacted_at: null, cotizacion_id: null,
}

afterEach(() => vi.unstubAllGlobals())

const mostrar = async (urlPublica: string) => {
  vi.stubGlobal("fetch", vi.fn((url: string) =>
    Promise.resolve(new Response(JSON.stringify(String(url).includes("notificaciones") ? {} : { carritos: [CARRITO], pendientes: 1 })))))
  render(<CatalogoCarritosAbandonadosTab urlPublica={urlPublica} />)
  await screen.findByText("Ana")
  return screen.queryAllByRole("link").find((a) => a.getAttribute("href")?.includes("wa.me"))
}

describe("mensaje para recuperar un carrito abandonado", () => {
  it("lleva al catálogo público, no al subdominio del panel", async () => {
    const enlace = await mostrar(PUBLICA)
    const texto = new URL(enlace!.getAttribute("href")!).searchParams.get("text")!
    expect(texto).toContain(PUBLICA)
    expect(texto).not.toContain(window.location.origin)
  })

  it("mientras no se sabe la dirección pública, no ofrece mandar un mensaje sin enlace", async () => {
    expect(await mostrar("")).toBeUndefined()
  })
})
