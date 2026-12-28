/**
 * supabase-js no lanza cuando una escritura falla: devuelve `{ error }`. Estas rutas lo
 * descartaban y contestaban que la acción se había hecho.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { mockAuthSuccess, createChainMock, mockSupabaseFrom, mockSumaLineasOrden, createPostRequest, parseResponse } from "./helpers"
import { supabaseAdmin } from "@/lib/supabase"

const { verifyUserTotpCode, sendCotizacionEmail, sendPasswordResetEmail, deleteInventarioImage, uploadInventarioImage, uploadAvatar, getOrderByPublicToken } = vi.hoisted(() => ({
  verifyUserTotpCode: vi.fn(),
  sendCotizacionEmail: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  deleteInventarioImage: vi.fn(),
  uploadInventarioImage: vi.fn(),
  uploadAvatar: vi.fn(),
  getOrderByPublicToken: vi.fn(),
}))

vi.mock("bcryptjs", () => ({ default: { hash: vi.fn().mockResolvedValue("hash"), compare: vi.fn() } }))
vi.mock("@/lib/auth-tokens", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth-tokens")>()),
  invalidateRefreshToken: vi.fn(),
}))
vi.mock("@/lib/totp", () => ({
  verifyUserTotpCode,
  verifyTOTP: () => true,
  decryptSecret: () => "secreto",
  encryptSecret: () => "cifrado",
  generateTOTPSecret: () => ({ secret: "secreto", uri: "otpauth://totp/x" }),
  generateBackupCodes: () => ["AAAA1111"],
  hashBackupCodes: async () => ["hash"],
}))
vi.mock("@/lib/subscriptions", () => ({ hasPlanFeature: vi.fn().mockResolvedValue(true) }))
vi.mock("@/lib/pdf", () => ({ generateCotizacionPDF: vi.fn().mockResolvedValue(Buffer.from("pdf")) }))
vi.mock("@/lib/cotizacion-pdf", () => ({ buildCotizacionPdfExtras: vi.fn().mockResolvedValue({}) }))
vi.mock("@/lib/email", () => ({ sendCotizacionEmail, sendPasswordResetEmail }))
vi.mock("@/lib/public-token", () => ({ getOrderByPublicToken }))
vi.mock("@/lib/notifications/queue", () => ({ queueNotification: vi.fn().mockResolvedValue(undefined) }))
vi.mock("@/lib/whatsapp/platform-config", () => ({
  getPlatformEvolutionConfig: () => ({ baseUrl: "http://wa.test", apiKey: "k" }),
  buildInstanceName: () => "org-1",
}))
vi.mock("@/lib/whatsapp/providers/evolution", () => ({ logoutInstance: vi.fn().mockResolvedValue({ success: true }) }))
vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  deleteInventarioImage,
  uploadInventarioImage,
  uploadAvatar,
  deleteAvatar: vi.fn(),
}))

const FALLO = { code: "57014", message: "canceling statement due to statement timeout" }

/** Tabla que se lee bien pero rechaza las escrituras indicadas. */
function tabla(lectura: unknown, operaciones: Array<"insert" | "update" | "delete"> = [], cuenta?: number) {
  const chain = createChainMock(lectura, null, cuenta)
  chain.maybeSingle = vi.fn().mockResolvedValue({ data: Array.isArray(lectura) ? lectura[0] ?? null : lectura, error: null })
  for (const op of operaciones) chain[op] = vi.fn(() => createChainMock(null, FALLO)) as never
  return chain
}

const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) })
const pedido = (method: string, body?: unknown, url = "http://localhost:3000/api/x") =>
  new Request(url, {
    method,
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  })

let errores: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.clearAllMocks()
  errores = vi.spyOn(console, "error").mockImplementation(() => {})
  mockAuthSuccess({ role: "ADMIN" })
  verifyUserTotpCode.mockResolvedValue({ valid: true })
  uploadInventarioImage.mockResolvedValue({ url: "https://x/nueva.png", path: "org-1/nueva.png" })
  uploadAvatar.mockResolvedValue({ url: "https://x/avatar.png" })
  vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: null, error: null } as never)
})
afterEach(() => errores.mockRestore())

describe("cuotas de un cobro", () => {
  it("no dice 'marcada como pagada' si no se guardó", async () => {
    const { PUT } = await import("@/app/api/ordenes/[id]/cuotas/route")
    mockSupabaseFrom({ cuotas_cobro: tabla({ id: "q1", pagada: false }, ["update"]) })
    const { status, body } = await parseResponse(await PUT(pedido("PUT", { cuotaId: "q1" }), ctx({ id: "o1" })))
    expect(status).toBe(500)
    expect(body.error).toBe("Error al marcar cuota")
  })

  it("el calendario que no se pudo agendar queda registrado y no corta el cobro", async () => {
    const { generarCuotasCobros } = await import("@/lib/ordenes/cuotas-cobro")
    mockSupabaseFrom({ organizations: tabla({ zona_horaria: "America/Argentina/Buenos_Aires" }), cuotas_cobro: tabla(null, ["insert"]) })
    await expect(generarCuotasCobros("org-1", "o1", [{ id: "c1", monto: 300, cuotas: 3 }])).resolves.toBeUndefined()
    expect(errores).toHaveBeenCalledWith(expect.stringContaining("[cuotas]"), "c1", FALLO)
  })
})

describe("POST /api/cotizaciones/[id]/enviar", () => {
  const cotizacion = {
    id: "rev-1", numero_cotizacion: "P-2", organization_id: "org-1", estado: "BORRADOR", revision_de: "cot-1", total: 100,
    fecha_vencimiento: "2026-12-31", items_cotizacion: [{ id: "i1" }], created_by: "user-1",
    ordenes_servicio: {
      id: "o1", numero_orden: 1, sucursal_id: null, tecnico_id: null,
      clientes: { nombre: "Ana", email: "ana@taller.test" }, organizations: { id: "org-1", nombre_mostrar: "Taller" },
    },
  }
  const enviar = async () => {
    const { POST } = await import("@/app/api/cotizaciones/[id]/enviar/route")
    return parseResponse(await POST(createPostRequest({}), ctx({ id: "rev-1" })))
  }

  it("si no quedó ENVIADA avisa que el correo salió y no toca la original ni la orden", async () => {
    const cotizaciones = tabla(cotizacion, ["update"])
    const ordenes = tabla({ id: "o1", estado: "RECIBIDO" })
    mockSupabaseFrom({ cotizaciones, ordenes_servicio: ordenes, items_cotizacion: tabla(null, [], 1), orden_eventos: tabla(null) })
    const { status, body } = await enviar()
    expect(sendCotizacionEmail).toHaveBeenCalledTimes(1)
    expect(status).toBe(500)
    expect(body.error).toMatch(/El correo le llegó al cliente/)
    // Un solo UPDATE: el que falló. La original no se da por reemplazada.
    expect(cotizaciones.update).toHaveBeenCalledTimes(1)
    expect(ordenes.update).not.toHaveBeenCalled()
  })

  it("si la orden no se actualizó lo dice y no registra el cambio de estado", async () => {
    mockSumaLineasOrden(100)
    const eventos = tabla(null)
    mockSupabaseFrom({
      cotizaciones: tabla(cotizacion), ordenes_servicio: tabla({ id: "o1", estado: "RECIBIDO" }, ["update"]),
      items_cotizacion: tabla(null, [], 1), orden_eventos: eventos,
    })
    const { status, body } = await enviar()
    expect(status).toBe(500)
    expect(body.error).toMatch(/la orden no se actualizó/)
    expect(eventos.insert).not.toHaveBeenCalled()
  })
})

describe("rechazo del cliente desde el portal", () => {
  const orden = {
    id: "o1", estado: "PRESUPUESTADO", organization_id: "org-1", cliente_id: "c1", numero_orden: 5,
    clientes: { id: "c1", nombre: "Juan" }, organizations: { nombre: "Taller" },
  }

  it("si la revisión sigue vigente no devuelve la original al presupuesto", async () => {
    const { POST } = await import("@/app/api/public/ordenes/[token]/reject-budget/route")
    getOrderByPublicToken.mockResolvedValue({ orden, error: null })
    const cotizaciones = tabla([{ id: "rev-1", revision_de: "cot-1" }], ["update"])
    mockSupabaseFrom({ ordenes_servicio: tabla([{ id: "o1" }]), cotizaciones, orden_eventos: tabla(null) })
    const { status } = await parseResponse(await POST(createPostRequest({ motivo: "Caro" }), ctx({ token: "t" })))
    expect(status).toBe(200)
    const cargas = (cotizaciones.update.mock.calls as unknown[][]).map((c) => c[0])
    expect(cargas).toEqual([expect.objectContaining({ estado: "RECHAZADA" })])
    expect(errores).toHaveBeenCalledWith(expect.stringContaining("[reject-budget]"), "o1", FALLO)
  })

  it("rechazar una revisión deja registro si la orden no recuperó su monto", async () => {
    const { POST } = await import("@/app/api/public/cotizaciones/[token]/rechazar/route")
    mockSumaLineasOrden(100)
    const cotizaciones = tabla({ id: "rev-1", estado: "ENVIADA", orden_id: "o1", organization_id: "org-1", revision_de: "cot-1" })
    cotizaciones.then = (resolver: any) => resolver({ data: [{ id: "cot-1", total: 100 }], error: null })
    mockSupabaseFrom({ cotizaciones, ordenes_servicio: tabla({ id: "o1", estado: "PRESUPUESTADO" }, ["update"]), orden_eventos: tabla(null) })
    const { status } = await parseResponse(await POST(createPostRequest({ motivo: "Caro" }), ctx({ token: "a".repeat(32) })))
    expect(status).toBe(200)
    expect(errores).toHaveBeenCalledWith(expect.stringContaining("[rechazar]"), "o1", FALLO)
  })
})

describe("checklists", () => {
  it("borrar el de una orden", async () => {
    const { DELETE } = await import("@/app/api/ordenes/[id]/checklist/route")
    mockSupabaseFrom({ ordenes_servicio: tabla({ id: "o1" }), checklist_recepcion: tabla(null, ["delete"]) })
    expect((await DELETE(pedido("DELETE"), ctx({ id: "o1" }))).status).toBe(500)
  })

  it("borrar una plantilla", async () => {
    const { DELETE } = await import("@/app/api/checklist-templates/[id]/route")
    mockSupabaseFrom({ checklist_templates: tabla({ id: "t1" }, ["delete"]), checklist_recepcion: tabla(null, [], 0) })
    expect((await DELETE(pedido("DELETE"), ctx({ id: "t1" }))).status).toBe(500)
  })

  it("borrar y reordenar ítems de una plantilla", async () => {
    const { DELETE, PUT } = await import("@/app/api/checklist-templates/[id]/items/route")
    mockSupabaseFrom({ checklist_templates: tabla({ id: "t1" }), checklist_template_items: tabla({ id: "i1" }, ["delete", "update"]) })
    expect((await DELETE(pedido("DELETE", undefined, "http://localhost/api/x?itemId=i1"), ctx({ id: "t1" }))).status).toBe(500)
    expect((await PUT(pedido("PUT", { items: [{ id: "i1", orden: 0 }] }), ctx({ id: "t1" }))).status).toBe(500)
  })
})

describe("foto de un artículo", () => {
  it("al reemplazarla, no borra el archivo anterior si su registro sigue", async () => {
    const { POST } = await import("@/app/api/inventario/[id]/imagen/route")
    mockSupabaseFrom({
      inventario: tabla({ id: "inv-1", imagen_path: "org-1/vieja.png" }),
      inventario_imagenes: tabla({ id: "img-1", path: "org-1/vieja.png" }, ["delete"]),
    })
    const archivo = { type: "image/png", size: 4, arrayBuffer: async () => new ArrayBuffer(4) }
    const req = { formData: async () => ({ get: () => archivo }) } as unknown as Request
    expect((await POST(req, ctx({ id: "inv-1" }))).status).toBe(500)
    expect(uploadInventarioImage).toHaveBeenCalled()
    expect(deleteInventarioImage).not.toHaveBeenCalled()
  })

  it("al quitar una foto antigua, no borra el archivo si el artículo la sigue mostrando", async () => {
    const { DELETE } = await import("@/app/api/inventario/[id]/imagen/route")
    mockSupabaseFrom({ inventario: tabla({ id: "inv-1", imagen_path: "org-1/vieja.png" }, ["update"]), inventario_imagenes: tabla([]) })
    expect((await DELETE(pedido("DELETE"), ctx({ id: "inv-1" }))).status).toBe(500)
    expect(deleteInventarioImage).not.toHaveBeenCalled()
  })
})

describe("cuenta del usuario", () => {
  const usuario = { id: "user-1", email: "a@taller.test", nombre: "Ana", totp_enabled: false, totp_secret: "x", locked_until: null, organizations: { slug: "taller" } }

  it("no dice 'contraseña actualizada' si no se guardó", async () => {
    const { POST } = await import("@/app/api/auth/reset-password/route")
    mockSupabaseFrom({ users: tabla(usuario, ["update"]) })
    expect((await POST(createPostRequest({ token: "tok", password: "nueva-clave-1" }))).status).toBe(500)
  })

  it("no manda un enlace de recuperación que no va a abrir", async () => {
    const { POST } = await import("@/app/api/auth/forgot-password/route")
    mockSupabaseFrom({ users: tabla(usuario, ["update"]) })
    expect((await POST(createPostRequest({ email: "a@taller.test" }))).status).toBe(500)
    expect(sendPasswordResetEmail).not.toHaveBeenCalled()
  })

  it.each([
    ["activar", "verify", false],
    ["desactivar", "disable", true],
    ["preparar", "setup", false],
    ["regenerar códigos", "backup-codes", true],
  ])("verificación en dos pasos: %s avisa si no se guardó", async (_nombre, ruta, activa) => {
    const rutas = {
      verify: () => import("@/app/api/auth/2fa/verify/route"),
      disable: () => import("@/app/api/auth/2fa/disable/route"),
      setup: () => import("@/app/api/auth/2fa/setup/route"),
      "backup-codes": () => import("@/app/api/auth/2fa/backup-codes/route"),
    }
    const { POST } = (await rutas[ruta as keyof typeof rutas]()) as { POST: (r: Request) => Promise<Response> }
    mockSupabaseFrom({ users: tabla({ ...usuario, totp_enabled: activa }, ["update"]) })
    const { status, body } = await parseResponse(await POST(createPostRequest({ code: "123456" })))
    expect(status).toBe(500)
    expect(body.error).toMatch(/^No se pud/)
    expect(body.backupCodes).toBeUndefined()
  })

  it("quitar la foto de perfil", async () => {
    const { DELETE } = await import("@/app/api/users/avatar/route")
    mockSupabaseFrom({ users: tabla(usuario, ["update"]) })
    expect((await DELETE()).status).toBe(500)
  })

  it("subir la foto de perfil", async () => {
    const { POST } = await import("@/app/api/users/avatar/route")
    mockSupabaseFrom({ users: tabla(usuario, ["update"]) })
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
    const archivo = { size: png.length, arrayBuffer: async () => png.buffer }
    const req = { formData: async () => ({ get: () => archivo }) } as unknown as Request
    expect((await POST(req)).status).toBe(500)
    expect(uploadAvatar).toHaveBeenCalled()
  })
})

describe("WhatsApp", () => {
  it("borrar la configuración", async () => {
    const { DELETE } = await import("@/app/api/whatsapp/config/route")
    mockSupabaseFrom({ whatsapp_config: tabla(null, ["delete"]) })
    expect((await DELETE()).status).toBe(500)
  })

  it.each([
    ["la conexión", ["update"], []],
    ["los avisos", [], ["update"]],
  ] as const)("desconectar: avisa si no se pudo apagar %s", async (_n, config, org) => {
    const { POST } = await import("@/app/api/whatsapp/evolution/logout/route")
    mockSupabaseFrom({ whatsapp_config: tabla(null, [...config]), organizations: tabla(null, [...org]) })
    expect((await POST()).status).toBe(500)
  })
})
