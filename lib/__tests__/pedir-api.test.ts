import { afterEach, describe, expect, it, vi } from "vitest"
import { ErrorDeApi, leerApi, mensajeDeError, MENSAJE_SIN_CONEXION, pedirApi } from "@/lib/pedir-api"

const servidor = (status: number, cuerpo: string) =>
  vi.stubGlobal("fetch", vi.fn(async () => new Response(cuerpo, { status })))
const fallo = (promesa: Promise<unknown>) => promesa.then(() => { throw new Error("no falló") }, (e: ErrorDeApi) => e)

afterEach(() => vi.unstubAllGlobals())

describe("pedirApi", () => {
  it("falla con el mensaje, el status y los datos del servidor", async () => {
    servidor(409, JSON.stringify({ error: "Está en uso", productos: 3 }))
    const err = await fallo(pedirApi("/api/x", { method: "DELETE" }, "No se pudo borrar."))
    expect(err).toBeInstanceOf(ErrorDeApi)
    expect(err).toMatchObject({ message: "Está en uso", status: 409, datos: { productos: 3 } })
  })

  it.each([["una página de error", "<html>502</html>"], ["un error que no es texto", '{"error":{"code":1}}'], ["null", "null"]])(
    "con %s usa el mensaje por defecto",
    async (_n, cuerpo) => {
      servidor(502, cuerpo)
      expect((await fallo(pedirApi("/api/x", undefined, "No se pudo borrar."))).message).toBe("No se pudo borrar.")
    }
  )

  it("sin conexión lo dice, con status 0", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")))
    expect(await fallo(pedirApi("/api/x", undefined, "x"))).toMatchObject({ message: MENSAJE_SIN_CONEXION, status: 0 })
  })

  it("leerApi devuelve los datos, o falla si el servidor contestó con un error", async () => {
    servidor(200, '{"data":[1]}')
    await expect(leerApi("/api/x")).resolves.toEqual({ data: [1] })
    servidor(500, '{"error":"Error interno"}')
    await expect(leerApi("/api/x")).rejects.toMatchObject({ status: 500 })
  })

  it("mensajeDeError no muestra el texto técnico de otros errores", () => {
    expect(mensajeDeError(new TypeError("x is undefined"), "No se pudo guardar.")).toBe("No se pudo guardar.")
    expect(mensajeDeError(new ErrorDeApi("Sin permiso", 403), "No se pudo guardar.")).toBe("Sin permiso")
  })
})
