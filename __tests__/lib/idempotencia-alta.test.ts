// @vitest-environment node
/**
 * Barrera de idempotencia de las altas que la cola offline reenvía (auditoría
 * 2026-12-09, 2.19): el reintento de una orden, un cliente o una recepción que
 * ya se creó tiene que devolver lo creado, no crear otro.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { conIdempotenciaDeAlta } from "@/lib/idempotencia-alta"
import { crearTablaIdempotencia } from "../helpers/fake-pago-idempotency"

let tabla: ReturnType<typeof crearTablaIdempotencia>

function usar(t: ReturnType<typeof crearTablaIdempotencia>) {
  tabla = t
  vi.mocked(supabaseAdmin.from).mockImplementation(((nombre: string) => {
    if (nombre !== "pago_idempotency") throw new Error(`tabla inesperada: ${nombre}`)
    return t.chain()
  }) as any)
}

const resumen = (body: any) => ({ id: body?.id, numeroOrden: body?.numeroOrden })
const orden = (key: unknown, org = "org-1") => ({
  organizationId: org,
  ambito: "orden" as const,
  idempotencyKey: key,
  resumen,
})

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
  usar(crearTablaIdempotencia())
})

describe("conIdempotenciaDeAlta", () => {
  it("sin clave corre el alta y no toca la tabla", async () => {
    const crear = vi.fn(async () => NextResponse.json({ id: "o1" }, { status: 201 }))

    const res = await conIdempotenciaDeAlta(orden(undefined), crear)

    expect(res.status).toBe(201)
    expect(crear).toHaveBeenCalledTimes(1)
    expect(supabaseAdmin.from).not.toHaveBeenCalled()
  })

  it("una clave que no es un string razonable se ignora (la rechaza el schema de la ruta)", async () => {
    const crear = vi.fn(async () => NextResponse.json({ id: "o1" }, { status: 201 }))

    await conIdempotenciaDeAlta(orden(123), crear)
    await conIdempotenciaDeAlta(orden("x".repeat(101)), crear)

    expect(crear).toHaveBeenCalledTimes(2)
    expect(supabaseAdmin.from).not.toHaveBeenCalled()
  })

  it("el reintento con la misma clave devuelve lo ya creado, sin crear de nuevo", async () => {
    let n = 0
    const crear = vi.fn(async () =>
      NextResponse.json({ id: `o${++n}`, numeroOrden: 7, cliente: { telefono: "1155550000" } }, { status: 201 })
    )

    const primero = await conIdempotenciaDeAlta(orden("clave-1"), crear)
    const segundo = await conIdempotenciaDeAlta(orden("clave-1"), crear)
    const tercero = await conIdempotenciaDeAlta(orden("clave-1"), crear)

    expect(crear).toHaveBeenCalledTimes(1)
    expect(primero.status).toBe(201)
    expect(segundo.status).toBe(201)
    expect(await segundo.json()).toEqual({ id: "o1", numeroOrden: 7, reintento: true })
    expect(await tercero.json()).toEqual({ id: "o1", numeroOrden: 7, reintento: true })
  })

  it("guarda solo el resumen: ni datos del cliente ni nada más de la respuesta", async () => {
    await conIdempotenciaDeAlta(orden("clave-1"), async () =>
      NextResponse.json(
        { id: "o1", numeroOrden: 7, password_dispositivo: "1234", cliente: { nombre: "Juan", telefono: "1155550000" } },
        { status: 201 }
      )
    )

    const [fila] = [...tabla.filas.values()]
    expect(fila.response).toEqual({ status: 201, body: { id: "o1", numeroOrden: 7, reintento: true } })
    expect(JSON.stringify(fila.response)).not.toContain("1155550000")
    expect(JSON.stringify(fila.response)).not.toContain("1234")
  })

  it("claves distintas crean cosas distintas", async () => {
    const crear = vi.fn(async () => NextResponse.json({}, { status: 201 }))

    await conIdempotenciaDeAlta(orden("clave-1"), crear)
    await conIdempotenciaDeAlta(orden("clave-2"), crear)

    expect(crear).toHaveBeenCalledTimes(2)
  })

  it("la misma clave en otra organización o en otro tipo de alta no se cruza", async () => {
    const crear = vi.fn(async () => NextResponse.json({}, { status: 201 }))

    await conIdempotenciaDeAlta(orden("clave-1", "org-1"), crear)
    await conIdempotenciaDeAlta(orden("clave-1", "org-2"), crear)
    await conIdempotenciaDeAlta(
      { organizationId: "org-1", ambito: "cliente", idempotencyKey: "clave-1", resumen },
      crear
    )

    expect(crear).toHaveBeenCalledTimes(3)
  })

  it("no pisa las claves de los cobros: las de alta llevan prefijo", async () => {
    await conIdempotenciaDeAlta(orden("clave-1"), async () => NextResponse.json({}, { status: 201 }))

    expect([...tabla.filas.values()].map((f) => f.idempotency_key)).toEqual(["alta:orden:clave-1"])
  })

  it("un reintento que llega mientras el primero sigue en curso recibe 409 y no crea", async () => {
    let terminar: (r: NextResponse) => void = () => {}
    const lento = vi.fn(() => new Promise<NextResponse>((resolve) => (terminar = resolve)))
    const otro = vi.fn(async () => NextResponse.json({ id: "duplicada" }, { status: 201 }))

    const enCurso = conIdempotenciaDeAlta(orden("clave-1"), lento)
    await vi.waitFor(() => expect(lento).toHaveBeenCalled())
    const reintento = await conIdempotenciaDeAlta(orden("clave-1"), otro)

    expect(reintento.status).toBe(409)
    expect((await reintento.json()).error).toContain("ya se está registrando")
    expect(otro).not.toHaveBeenCalled()

    terminar(NextResponse.json({ id: "o1" }, { status: 201 }))
    await enCurso
    const despues = await conIdempotenciaDeAlta(orden("clave-1"), otro)
    expect(await despues.json()).toEqual({ id: "o1", reintento: true })
    expect(otro).not.toHaveBeenCalled()
  })

  it("si el alta responde con error, la clave se libera y el reintento vuelve a intentar", async () => {
    const crear = vi
      .fn()
      .mockResolvedValueOnce(NextResponse.json({ error: "Error al crear orden" }, { status: 500 }))
      .mockResolvedValueOnce(NextResponse.json({ id: "o1" }, { status: 201 }))

    const primero = await conIdempotenciaDeAlta(orden("clave-1"), crear)
    expect(primero.status).toBe(500)
    expect(tabla.filas.size).toBe(0)

    const segundo = await conIdempotenciaDeAlta(orden("clave-1"), crear)
    expect(segundo.status).toBe(201)
    expect(crear).toHaveBeenCalledTimes(2)
  })

  it("si el alta lanza, la clave se libera y el error sigue su camino", async () => {
    const crear = vi.fn(async () => {
      throw new Error("se cayó")
    })

    await expect(conIdempotenciaDeAlta(orden("clave-1"), crear)).rejects.toThrow("se cayó")
    expect(tabla.filas.size).toBe(0)
  })

  it("si la tabla no está disponible, crea igual (sin barrera)", async () => {
    usar(crearTablaIdempotencia({ errorAlInsertar: { code: "42P01", message: "relation does not exist" } }))
    const crear = vi.fn(async () => NextResponse.json({ id: "o1" }, { status: 201 }))

    const res = await conIdempotenciaDeAlta(orden("clave-1"), crear)

    expect(res.status).toBe(201)
    expect(crear).toHaveBeenCalledTimes(1)
  })

  it("un reclamo viejo sin respuesta no se repite: avisa que quedó a medias", async () => {
    tabla.filas.set("org-1|alta:orden:clave-1", {
      organization_id: "org-1",
      idempotency_key: "alta:orden:clave-1",
      response: null,
      created_at: new Date(Date.now() - 10 * 60_000).toISOString(),
    })
    const crear = vi.fn(async () => NextResponse.json({ id: "duplicada" }, { status: 201 }))

    const res = await conIdempotenciaDeAlta(orden("clave-1"), crear)

    expect(res.status).toBe(409)
    expect((await res.json()).error).toContain("a medio registrar")
    expect(crear).not.toHaveBeenCalled()
  })
})
