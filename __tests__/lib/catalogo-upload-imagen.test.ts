import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const compressImage = vi.fn()
vi.mock("@/lib/image-compression", () => ({ compressImage: (...a: unknown[]) => compressImage(...a) }))

import { prepararImagenCatalogo, subirImagenCatalogo, CATALOGO_UPLOAD_MAX_BYTES } from "@/lib/catalogo/upload-imagen"

function archivo(bytes: number, name: string, type: string) {
  return new File([new Uint8Array(bytes)], name, { type })
}

describe("subida de imágenes del catálogo", () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    compressImage.mockReset()
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())

  it("achica la foto del celular antes de subirla (la causa del bug: 6 MB > límite de 4 MB)", async () => {
    const original = archivo(6 * 1024 * 1024, "IMG_1.jpg", "image/jpeg")
    const chica = archivo(300 * 1024, "IMG_1.jpg", "image/jpeg")
    compressImage.mockResolvedValue(chica)
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ url: "https://x/y.jpg" }), { status: 200 }))

    const url = await subirImagenCatalogo(original)

    expect(url).toBe("https://x/y.jpg")
    expect(compressImage).toHaveBeenCalledTimes(1)
    const enviado = (fetchMock.mock.calls[0][1].body as FormData).get("file") as File
    expect(enviado.size).toBeLessThan(CATALOGO_UPLOAD_MAX_BYTES)
  })

  it("el banner se comprime con un perfil más ancho que el de producto", async () => {
    compressImage.mockImplementation(async (f: File) => f)
    await prepararImagenCatalogo(archivo(10, "b.jpg", "image/jpeg"), "banner")
    await prepararImagenCatalogo(archivo(10, "p.jpg", "image/jpeg"), "producto")
    expect(compressImage.mock.calls[0][1].maxWidthOrHeight).toBeGreaterThan(compressImage.mock.calls[1][1].maxWidthOrHeight)
  })

  it("rechaza archivos que no son imagen sin llamar al servidor", async () => {
    await expect(subirImagenCatalogo(archivo(10, "lista.pdf", "application/pdf"))).rejects.toThrow(/no es una imagen/i)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("acepta una foto sin tipo MIME si la extensión es de imagen y la manda como JPEG", async () => {
    compressImage.mockImplementation(async (f: File) => new File([f], f.name, { type: f.type }))
    const lista = await prepararImagenCatalogo(archivo(10, "foto.jpg", ""))
    expect(lista.type).toBe("image/jpeg")
  })

  it("avisa claro cuando el navegador no puede leer un HEIC", async () => {
    compressImage.mockImplementation(async (f: File) => f) // no pudo procesarla
    await expect(prepararImagenCatalogo(archivo(10, "IMG.heic", "image/heic"))).rejects.toThrow(/HEIC/)
  })

  it("si no se pudo achicar y sigue pesada, no la manda", async () => {
    compressImage.mockImplementation(async (f: File) => f)
    await expect(subirImagenCatalogo(archivo(5 * 1024 * 1024, "g.jpg", "image/jpeg"))).rejects.toThrow(/pesada/i)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("un 413 que no es JSON da un mensaje entendible, no 'Unexpected token'", async () => {
    compressImage.mockImplementation(async (f: File) => f)
    fetchMock.mockResolvedValue(new Response("Request Entity Too Large", { status: 413 }))
    await expect(subirImagenCatalogo(archivo(10, "a.jpg", "image/jpeg"))).rejects.toThrow(/demasiado pesada/i)
  })

  it("propaga el mensaje de error del servidor", async () => {
    compressImage.mockImplementation(async (f: File) => f)
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: "Solo JPG, PNG o WEBP" }), { status: 400 }))
    await expect(subirImagenCatalogo(archivo(10, "a.jpg", "image/jpeg"))).rejects.toThrow("Solo JPG, PNG o WEBP")
  })
})
