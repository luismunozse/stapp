// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import { unzipSync, strFromU8 } from "fflate"
import { createChainMock, mockSupabaseFrom } from "../../api/helpers"
import {
  isAllowedPdfUrl, fetchAllRows, collectPdfs, buildReadme, buildOrganizationExportStream,
} from "@/lib/account-deletion/export-organization"
import { supabaseAdmin } from "@/lib/supabase"

const pdfOk = () => new Response(new Uint8Array([37, 80, 68, 70]), { status: 200 })
const row = (n: number, url: string | null) => ({ id: `c${n}`, numero: `0001-${n}`, pdf_url: url })

describe("isAllowedPdfUrl", () => {
  it.each([
    ["https://www.tusfacturas.app/x.pdf", true],
    ["https://tusfacturas.app/x.pdf", true],
    ["http://www.tusfacturas.app/x.pdf", false],
    ["https://tusfacturas.app.evil.com/x.pdf", false],
    ["https://eviltusfacturas.app/x.pdf", false],
    ["https://evil.com/tusfacturas.app", false],
    ["https://www.tusfacturas.app@evil.com/x.pdf", false],
    ["https://evil.com/#.tusfacturas.app", false],
    ["https://www.tusfacturas.app:8443/x.pdf", false],
    ["no es una url", false],
  ])("%s -> %s", (url, esperado) => expect(isAllowedPdfUrl(url)).toBe(esperado))
})

describe("collectPdfs", () => {
  const deadline = () => Date.now() + 60_000

  it("baja los permitidos, sin seguir redirects, y manda el resto a pendientes", async () => {
    const fetchImpl = vi.fn(async () => pdfOk()) as unknown as typeof fetch
    const r = await collectPdfs(
      [row(1, "https://www.tusfacturas.app/a.pdf"), row(2, "https://evil.com/b.pdf"), row(3, null)],
      deadline(),
      { fetchImpl }
    )
    expect(r.files).toHaveLength(1)
    expect(r.files[0].name).toBe("0001-1-c1.pdf")
    expect(r.pending).toEqual([
      { comprobante: "0001-2", url: "https://evil.com/b.pdf", motivo: "host no permitido" },
      { comprobante: "0001-3", url: "", motivo: "sin link de PDF (emitido directo en ARCA)" },
    ])
    expect(vi.mocked(fetchImpl).mock.calls[0][1]).toMatchObject({ redirect: "error" })
    expect(vi.mocked(fetchImpl)).toHaveBeenCalledTimes(1)
  })

  it("respeta el tope de archivos: lo que no entra queda en pendientes con su link", async () => {
    const fetchImpl = vi.fn(async () => pdfOk()) as unknown as typeof fetch
    const rows = [1, 2, 3].map((n) => row(n, `https://www.tusfacturas.app/${n}.pdf`))
    const r = await collectPdfs(rows, deadline(), { fetchImpl, maxFiles: 2 })
    expect(r.files).toHaveLength(2)
    expect(r.pending).toHaveLength(1)
    expect(r.pending[0].motivo).toMatch(/tope/)
    expect(r.pending[0].url).toBe("https://www.tusfacturas.app/3.pdf")
    expect(vi.mocked(fetchImpl)).toHaveBeenCalledTimes(2)
  })

  it("respeta el tope de bytes", async () => {
    const fetchImpl = vi.fn(async () => new Response(new Uint8Array(600), { status: 200 })) as unknown as typeof fetch
    const rows = [1, 2].map((n) => row(n, `https://www.tusfacturas.app/${n}.pdf`))
    const r = await collectPdfs(rows, deadline(), { fetchImpl, maxBytes: 1000 })
    expect(r.files).toHaveLength(1)
    expect(r.pending[0].motivo).toMatch(/tope/)
  })

  it("descarga en secuencia (nunca dos a la vez)", async () => {
    let enVuelo = 0
    let maxEnVuelo = 0
    const fetchImpl = vi.fn(async () => {
      enVuelo++
      maxEnVuelo = Math.max(maxEnVuelo, enVuelo)
      await new Promise((r) => setTimeout(r, 5))
      enVuelo--
      return pdfOk()
    }) as unknown as typeof fetch
    const rows = [1, 2, 3, 4].map((n) => row(n, `https://www.tusfacturas.app/${n}.pdf`))
    const r = await collectPdfs(rows, deadline(), { fetchImpl })
    expect(r.files).toHaveLength(4)
    expect(maxEnVuelo).toBe(1)
  })

  it("rechaza por Content-Length mayor al presupuesto restante", async () => {
    const fetchImpl = vi.fn(
      async () => new Response(new Uint8Array(10), { status: 200, headers: { "content-length": "5000" } })
    ) as unknown as typeof fetch
    const r = await collectPdfs([row(1, "https://www.tusfacturas.app/1.pdf")], deadline(), { fetchImpl, maxBytes: 1000 })
    expect(r.files).toHaveLength(0)
    expect(r.pending[0].motivo).toMatch(/tope/)
  })

  it("corta la lectura si el cuerpo supera el presupuesto aunque Content-Length mienta", async () => {
    const fetchImpl = vi.fn(async () => {
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new Uint8Array(600))
          c.enqueue(new Uint8Array(600))
          c.close()
        },
      })
      return new Response(body, { status: 200, headers: { "content-length": "10" } })
    }) as unknown as typeof fetch
    const r = await collectPdfs([row(1, "https://www.tusfacturas.app/1.pdf")], deadline(), { fetchImpl, maxBytes: 1000 })
    expect(r.files).toHaveLength(0)
    expect(r.pending[0].motivo).toMatch(/tope/)
  })

  it("pasado el deadline no baja más y lo informa", async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch
    const r = await collectPdfs([row(1, "https://www.tusfacturas.app/1.pdf")], Date.now() - 1, { fetchImpl })
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(r.pending[0].motivo).toMatch(/tiempo/)
  })

  it("un fetch abortado por el deadline informa el presupuesto de tiempo", async () => {
    const fetchImpl = vi.fn(
      (_url: unknown, init?: RequestInit) =>
        new Promise<Response>((_res, rej) => init?.signal?.addEventListener("abort", () => rej(new Error("abort"))))
    ) as unknown as typeof fetch
    const r = await collectPdfs([row(1, "https://www.tusfacturas.app/1.pdf")], Date.now() + 30, { fetchImpl })
    expect(r.pending[0].motivo).toMatch(/tiempo/)
  })

  it("cancela el cuerpo cuando la respuesta no es ok", async () => {
    const cancel = vi.fn()
    const body = new ReadableStream<Uint8Array>({ cancel })
    const fetchImpl = vi.fn(async () => new Response(body, { status: 500 })) as unknown as typeof fetch
    const r = await collectPdfs([row(1, "https://www.tusfacturas.app/1.pdf")], deadline(), { fetchImpl })
    expect(r.pending[0].motivo).toBe("HTTP 500")
    expect(cancel).toHaveBeenCalled()
  })

  it("un HTTP 404 o un error de red no rompen el respaldo", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response("x", { status: 404 }))
      .mockRejectedValueOnce(new Error("timeout")) as unknown as typeof fetch
    const rows = [1, 2].map((n) => row(n, `https://www.tusfacturas.app/${n}.pdf`))
    const r = await collectPdfs(rows, deadline(), { fetchImpl })
    expect(r.files).toHaveLength(0)
    expect(r.pending.map((p) => p.motivo)).toEqual(["HTTP 404", "no se pudo descargar"])
  })
})

describe("fetchAllRows", () => {
  it("pagina de a 1000 hasta agotar (2500 filas = 3 pedidos)", async () => {
    const all = Array.from({ length: 2500 }, (_, i) => ({ id: String(i) }))
    const range = vi.fn(async (from: number, to: number) => ({ data: all.slice(from, to + 1), error: null }))
    const chain: Record<string, unknown> = {}
    chain.select = vi.fn(() => chain)
    chain.order = vi.fn(() => chain)
    chain.range = range
    vi.mocked(supabaseAdmin.from).mockReturnValue(chain as never)
    expect(await fetchAllRows("clientes", "*", (q) => q)).toHaveLength(2500)
    expect(range).toHaveBeenCalledTimes(3)
  })

  it("un error de la BD tira con el nombre de la tabla", async () => {
    mockSupabaseFrom({ clientes: createChainMock(null, { message: "down" }) })
    await expect(fetchAllRows("clientes", "*", (q) => q)).rejects.toThrow(/clientes: down/)
  })
})

describe("buildReadme", () => {
  it("siempre avisa que la documentación fiscal es obligación del taller", () => {
    const t = buildReadme({ orgNombre: "Taller", slug: "taller", generadoEn: new Date("2026-10-05T12:00:00Z"), pdfIncluidos: 3, pendientes: 0 })
    expect(t).toMatch(/obligaci[oó]n del taller/i)
    expect(t).not.toMatch(/pdfs-pendientes/)
  })
  it("si hubo pendientes explica el tope y apunta a pdfs-pendientes.csv", () => {
    const t = buildReadme({ orgNombre: "Taller", slug: "taller", generadoEn: new Date(), pdfIncluidos: 300, pendientes: 12 })
    expect(t).toMatch(/pdfs-pendientes\.csv/)
    expect(t).toMatch(/12/)
  })
})

describe("buildOrganizationExportStream", () => {
  beforeEach(() => vi.clearAllMocks())

  // Las que suma agregarDatosDelTaller (probado en export-datos.test.ts).
  const TABLAS_DATOS = [
    "users", "ordenes_servicio", "inventario", "proveedores", "cotizaciones", "ordenes_compra", "orden_eventos",
    "cobros_orden", "orden_danos", "recepciones", "garantias", "garantias_venta", "reclamos_garantia", "vehiculos",
    "movimientos_inventario", "inventario_series", "inventario_lotes", "proveedor_contactos", "servicios",
    "movimientos_caja", "turnos", "mantenimientos",
  ] as const
  type TablasDatos = Record<(typeof TABLAS_DATOS)[number], ReturnType<typeof createChainMock>>

  const tables = (over: Record<string, ReturnType<typeof createChainMock>> = {}) => ({
    ...(Object.fromEntries(TABLAS_DATOS.map((t) => [t, createChainMock([], null)])) as TablasDatos),
    clientes: createChainMock([{ id: "k1", nombre: "Ana" }], null),
    ventas: createChainMock([{ id: "v1", total: 100 }], null),
    items_venta: createChainMock([{ id: "i1", venta_id: "v1" }], null),
    pagos_venta: createChainMock([{ id: "p1", venta_id: "v1", monto: 100 }], null),
    facturas: createChainMock(
      [
        { id: "f1", numero_factura: "A-1", orden_id: "ord1", venta_id: null, organization_id: "o1" },
        { id: "f2", numero_factura: "POS-2", orden_id: null, venta_id: "v1", organization_id: "o1" },
      ],
      null
    ),
    notas_credito: createChainMock([], null),
    cuenta_corriente: createChainMock([], null),
    comprobantes_fiscales: createChainMock([], null),
    ...over,
  })

  it("arma el ZIP: CSVs, PDFs, sin provider_response y sin la unión interna de facturas", async () => {
    const comprobantes = createChainMock(
      [
        { id: "c1", numero: "0001-1", estado: "emitido", pdf_url: "https://www.tusfacturas.app/1.pdf", total: -50 },
        { id: "c2", numero: "0001-2", estado: "emitido", pdf_url: "https://otro.com/2.pdf", total: 10 },
      ],
      null
    )
    const t = tables({ comprobantes_fiscales: comprobantes })
    mockSupabaseFrom(t)
    const fetchImpl = vi.fn(async () => pdfOk()) as unknown as typeof fetch

    const bytes = new Uint8Array(await new Response(buildOrganizationExportStream({ id: "o1", nombre: "Taller", slug: "taller" }, { fetchImpl })).arrayBuffer())
    const files = unzipSync(bytes)

    expect(Object.keys(files).sort()).toEqual([
      "LEEME.txt",
      "caja_movimientos.csv",
      "clientes.csv",
      "compras.csv",
      "compras_items.csv",
      "comprobantes_fiscales.csv",
      "comprobantes_pdf/0001-1-c1.pdf",
      "cuenta_corriente.csv",
      "facturas.csv",
      "garantias.csv",
      "garantias_reclamos.csv",
      "garantias_venta.csv",
      "inventario.csv",
      "inventario_lotes.csv",
      "inventario_movimientos.csv",
      "inventario_series.csv",
      "mantenimientos.csv",
      "notas_credito.csv",
      "ordenes.csv",
      "ordenes_checklist.csv",
      "ordenes_cobros.csv",
      "ordenes_danos.csv",
      "ordenes_historial.csv",
      "ordenes_repuestos.csv",
      "ordenes_servicios.csv",
      "pdfs-pendientes.csv",
      "presupuestos.csv",
      "presupuestos_items.csv",
      "proveedores.csv",
      "proveedores_contactos.csv",
      "recepciones.csv",
      "servicios.csv",
      "turnos.csv",
      "vehiculos.csv",
      "ventas.csv",
      "ventas_items.csv",
      "ventas_pagos.csv",
    ])
    // El LEEME nombra cada planilla que viene en el ZIP.
    for (const n of Object.keys(files).filter((f) => f.endsWith(".csv") && f !== "pdfs-pendientes.csv")) {
      expect(strFromU8(files["LEEME.txt"])).toContain(n)
    }
    expect(strFromU8(files["comprobantes_fiscales.csv"])).toContain("-50")
    expect(strFromU8(files["comprobantes_fiscales.csv"])).not.toContain("'-50")
    expect(strFromU8(files["facturas.csv"])).not.toContain("ordenes_servicio")
    expect(strFromU8(files["facturas.csv"])).toContain("POS-2")
    expect(strFromU8(files["pdfs-pendientes.csv"])).toContain("https://otro.com/2.pdf")
    expect(String(comprobantes.select.mock.calls[0][0])).not.toContain("provider_response")
    expect(strFromU8(files["LEEME.txt"])).toMatch(/obligaci[oó]n del taller/i)
  })

  describe("comprobantes_fiscales: columnas de la anulación (migración 371)", () => {
    const NUEVAS = ["cbte_tipo", "comprobante_asociado_id", "anulado_at", "motivo"]

    it("pide cbte_tipo, comprobante_asociado_id, anulado_at y motivo, y los vuelca al CSV", async () => {
      const comprobantes = createChainMock(
        [
          { id: "c1", numero: "0003-00000001", estado: "anulado", cbte_tipo: 6, comprobante_asociado_id: null, anulado_at: "2026-10-20T13:00:00Z", motivo: null, pdf_url: null, total: 1210 },
          { id: "n1", numero: "0003-00000002", estado: "emitido", cbte_tipo: 8, comprobante_asociado_id: "c1", anulado_at: null, motivo: "devolucion_total", pdf_url: null, total: 1210 },
        ],
        null
      )
      mockSupabaseFrom(tables({ comprobantes_fiscales: comprobantes }))
      const bytes = new Uint8Array(await new Response(buildOrganizationExportStream({ id: "o1", nombre: "T", slug: "t" })).arrayBuffer())
      const csv = strFromU8(unzipSync(bytes)["comprobantes_fiscales.csv"])

      const select = String(comprobantes.select.mock.calls[0][0])
      for (const col of NUEVAS) expect(select).toContain(col)
      expect(select).not.toContain("provider_response")
      const [cabecera, ...filas] = csv.trim().split(/\r?\n/)
      for (const col of NUEVAS) expect(cabecera.split(",")).toContain(col)
      // La nota de credito apunta a su factura y lleva el motivo; la factura, la fecha de anulacion.
      expect(filas.find((f) => f.startsWith("n1,"))).toContain("c1")
      expect(filas.find((f) => f.startsWith("n1,"))).toContain("devolucion_total")
      expect(filas.find((f) => f.startsWith("c1,"))).toContain("2026-10-20T13:00:00Z")
    })

    it("sin la migración (columna inexistente) reintenta con las columnas anteriores y el respaldo sale igual", async () => {
      const selects: string[] = []
      const chain = createChainMock([{ id: "c1", numero: "0001-1", estado: "emitido", pdf_url: null, total: 5 }], null)
      chain.select = vi.fn((select: string) => {
        selects.push(select)
        const falla = NUEVAS.some((c) => select.includes(c))
        const res = falla
          ? { data: null, error: { code: "42703", message: 'column "comprobante_asociado_id" does not exist' } }
          : { data: [{ id: "c1", numero: "0001-1", estado: "emitido", pdf_url: null, total: 5 }], error: null }
        chain.then = (resolve: any, reject?: any) => Promise.resolve(res).then(resolve, reject)
        return chain
      }) as never
      mockSupabaseFrom(tables({ comprobantes_fiscales: chain }))

      const bytes = new Uint8Array(await new Response(buildOrganizationExportStream({ id: "o1", nombre: "T", slug: "t" })).arrayBuffer())
      const files = unzipSync(bytes)

      expect(selects).toHaveLength(2)
      for (const col of NUEVAS) expect(selects[1]).not.toContain(col)
      expect(selects[1]).not.toContain("provider_response")
      expect(strFromU8(files["comprobantes_fiscales.csv"])).toContain("0001-1")
      // Cada intento esta acotado por organizacion (el reintento no pierde el filtro).
      expect(chain.eq.mock.calls.filter(([col, val]) => col === "organization_id" && val === "o1")).toHaveLength(2)
    })

    it("un error de la BD que no es de columna faltante sigue tirando y no se reintenta", async () => {
      // La base responde bien a un segundo pedido: si el export reintentara cualquier
      // error, terminaria "bien" con datos de un intento que no debio existir.
      const selects: string[] = []
      const chain = createChainMock([], null)
      chain.select = vi.fn((select: string) => {
        selects.push(select)
        const res = selects.length === 1 ? { data: null, error: { code: "XX000", message: "down" } } : { data: [], error: null }
        chain.then = (resolve: any, reject?: any) => Promise.resolve(res).then(resolve, reject)
        return chain
      }) as never
      mockSupabaseFrom(tables({ comprobantes_fiscales: chain }))
      await expect(
        new Response(buildOrganizationExportStream({ id: "o1", nombre: "T", slug: "t" })).arrayBuffer()
      ).rejects.toThrow(/comprobantes_fiscales: down/)
      expect(selects).toHaveLength(1)
    })
  })

  it("todas las consultas se acotan por la organización de la sesión", async () => {
    const t = tables()
    mockSupabaseFrom(t)
    await new Response(buildOrganizationExportStream({ id: "o1", nombre: "Taller", slug: "taller" })).arrayBuffer()
    for (const name of ["clientes", "ventas", "facturas", "notas_credito", "cuenta_corriente", "comprobantes_fiscales", ...TABLAS_DATOS] as const) {
      expect(t[name].eq).toHaveBeenCalledWith("organization_id", "o1")
    }
    expect(String(t.facturas.select.mock.calls[0][0])).not.toContain("ordenes_servicio")
    expect(t.items_venta.in).toHaveBeenCalledWith("venta_id", ["v1"])
    expect(t.pagos_venta.in).toHaveBeenCalledWith("venta_id", ["v1"])
  })

  it("si falla la lectura de una tabla el stream falla (no hay CSV vacío silencioso)", async () => {
    mockSupabaseFrom(tables({ clientes: createChainMock(null, { message: "down" }) }))
    await expect(
      new Response(buildOrganizationExportStream({ id: "o1", nombre: "Taller", slug: "taller" })).arrayBuffer()
    ).rejects.toThrow(/clientes: down/)
  })

  it("los montos fiscales llegan al CSV como números aunque la BD los devuelva como string", async () => {
    mockSupabaseFrom(
      tables({
        comprobantes_fiscales: createChainMock([{ id: "c1", numero: "1", estado: "rechazado", pdf_url: null, total: "-50.25" }], null),
        facturas: createChainMock([{ id: "f1", subtotal: "-10.5", iva: "-2.1", total: "-12.6", monto_abonado: "-1.5" }], null),
        notas_credito: createChainMock([{ id: "n1", monto: "-30.75" }], null),
        cuenta_corriente: createChainMock([{ id: "m1", monto: "-20.5", saldo_posterior: "-5.25" }], null),
      })
    )
    const bytes = new Uint8Array(await new Response(buildOrganizationExportStream({ id: "o1", nombre: "T", slug: "t" })).arrayBuffer())
    const files = unzipSync(bytes)
    for (const [file, valor] of [
      ["comprobantes_fiscales.csv", "-50.25"],
      ["facturas.csv", "-12.6"],
      ["facturas.csv", "-10.5"],
      ["facturas.csv", "-2.1"],
      ["facturas.csv", "-1.5"],
      ["notas_credito.csv", "-30.75"],
      ["cuenta_corriente.csv", "-20.5"],
      ["cuenta_corriente.csv", "-5.25"],
    ]) {
      const csv = strFromU8(files[file])
      expect(csv).toContain(valor)
      expect(csv).not.toContain(`'${valor}`)
    }
  })
})
