import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { canEmitirFacturaElectronica } from "@/lib/facturacion/access"
import { emitirFacturaArca } from "@/lib/facturacion/arca/factura-ruta"
import { isArcaProduction } from "@/lib/facturacion/arca/env"
import { ArcaStappCertError } from "@/lib/facturacion/arca/stapp-cert"
import {
  resolverCredenciales,
  CredencialesIncompletasError,
  type CredencialesResueltas,
} from "@/lib/facturacion/resolver-credenciales"
import { mapVentaToEmitirInput } from "@/lib/facturacion/map-venta"
import { isMissingColumnError } from "@/lib/db-errors"
import { SAFE_COLUMNS } from "@/lib/facturacion/comprobante-columns"
import { FILTRO_SIN_NC } from "@/lib/facturacion/cbte-tipo"

// ARCA puede tardar: si la función se corta después del envío, el comprobante queda
// "pendiente". 60 s en lugar de los 30 generales (también en vercel.json).
export const maxDuration = 60

export async function POST(request: Request) {
  const { error, organizationId } = await requireAdmin()
  if (error) return error

  // El toggle es una preferencia opt-in; se re-valida siempre server-side,
  // nunca se confía en que el cliente ya lo haya chequeado.
  if (!(await canEmitirFacturaElectronica(organizationId!))) {
    return NextResponse.json({ error: "Facturación electrónica no disponible" }, { status: 403 })
  }

  const { ventaId } = (await request.json().catch(() => ({}))) as { ventaId?: string }
  if (!ventaId) return NextResponse.json({ error: "Falta ventaId" }, { status: 400 })

  // Idempotencia amigable: si ya existe un comprobante emitido para esta
  // venta (org-scoped), no se vuelve a emitir contra el proveedor. Esto es
  // solo un atajo de UX; la garantía real contra la carrera vive en el
  // índice único parcial de la migración (uq_comprobante_venta_activo),
  // aplicado más abajo en el INSERT.
  //
  // Solo cuentan las FACTURAS: anular una deja en la misma venta una nota de
  // crédito fiscal emitida, que no es "la factura de esta venta". Se pide UNA fila
  // (la más nueva) y no `maybeSingle` pelado, porque una venta refacturada tiene
  // varias filas históricas.
  const buscarEmitida = (soloFacturas: boolean) => {
    const query = supabaseAdmin
      .from("comprobantes_fiscales")
      .select(SAFE_COLUMNS)
      .eq("venta_id", ventaId)
      .eq("organization_id", organizationId!)
      .eq("estado", "emitido")
    return (soloFacturas ? query.or(FILTRO_SIN_NC) : query)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle()
  }
  let { data: existing, error: existingErr } = await buscarEmitida(true)
  if (existingErr && isMissingColumnError(existingErr)) {
    // Sin la migración 370 no existe `cbte_tipo`, y sin ella tampoco hay notas de
    // crédito: el atajo sigue valiendo sin el filtro. Emitir no puede depender de
    // una columna que llegó después.
    ;({ data: existing, error: existingErr } = await buscarEmitida(false))
  }
  if (existingErr) {
    return NextResponse.json({ error: "No se pudo verificar el comprobante" }, { status: 500 })
  }
  if (existing) return NextResponse.json({ comprobante: existing, yaEmitido: true }, { status: 409 })

  const { data: venta, error: ventaErr } = await supabaseAdmin
    .from("ventas")
    .select("*")
    .eq("id", ventaId)
    .eq("organization_id", organizationId!)
    .single()
  if (ventaErr || !venta) return NextResponse.json({ error: "Venta no encontrada" }, { status: 404 })

  // Solo ventas vigentes y sin devoluciones: la factura sale por el total y
  // los items originales, así que con productos devueltos facturaría de más
  // (y una venta anulada no se factura).
  if (venta.estado !== "COMPLETADA") {
    return NextResponse.json({ error: "Solo se pueden facturar ventas completadas" }, { status: 409 })
  }
  // ARCA no autoriza un comprobante en $0 (ni negativo): se corta antes de
  // crear el pendiente para no dejar un rechazado inútil en el historial.
  if (!(Number(venta.total) > 0)) {
    return NextResponse.json({ error: "No se puede facturar una venta en $0" }, { status: 422 })
  }
  const { count: devoluciones, error: devErr } = await supabaseAdmin
    .from("devoluciones_venta")
    .select("id", { count: "exact", head: true })
    .eq("venta_id", ventaId)
  if (devErr) {
    return NextResponse.json({ error: "No se pudieron verificar las devoluciones de la venta" }, { status: 500 })
  }
  if ((devoluciones ?? 0) > 0) {
    return NextResponse.json(
      { error: "La venta tiene devoluciones: la factura saldría por el total original." },
      { status: 409 }
    )
  }

  const { data: items, error: itemsErr } = await supabaseAdmin
    .from("items_venta")
    .select("*")
    .eq("venta_id", ventaId)
  if (itemsErr) {
    return NextResponse.json({ error: "No se pudieron cargar los items de la venta" }, { status: 500 })
  }

  const { data: cred, error: credErr } = await supabaseAdmin
    .from("facturacion_credenciales")
    .select("*")
    .eq("organization_id", organizationId!)
    .single()
  if (credErr) return NextResponse.json({ error: "No se pudieron cargar las credenciales" }, { status: 500 })
  if (!cred) return NextResponse.json({ error: "Credenciales no configuradas" }, { status: 400 })

  // El ambiente ARCA se resuelve SOLO para filas de ARCA: `isArcaProduction()`
  // tira si NODE_ENV=production y ARCA_ENV no está seteada, y una fila que no
  // es de ARCA tiene que llegar a su propio mensaje (ProveedorRetiradoError).
  const esArca = cred.provider === "arca" || cred.provider === "arca_delegado"
  let production = false
  if (esArca) {
    try {
      production = isArcaProduction()
    } catch {
      return NextResponse.json({ error: "Ambiente ARCA no configurado" }, { status: 500 })
    }
  }

  // Los secretos se desencriptan recién acá, en memoria, para llamar al
  // proveedor; nunca se loguean ni se devuelven en la respuesta.
  let resuelto: CredencialesResueltas
  try {
    resuelto = resolverCredenciales({ row: cred, organizationId: organizationId!, production })
  } catch (e) {
    if (e instanceof CredencialesIncompletasError) {
      return NextResponse.json({ error: e.message }, { status: 400 })
    }
    if (e instanceof ArcaStappCertError) {
      // Configuración de la PLATAFORMA, no del taller: si falta, todas las
      // orgs delegadas dejan de facturar a la vez. Se nombra para que el
      // mensaje no mande a leer logs.
      console.error("[facturacion] certificado de plataforma mal configurado", e.message)
      return NextResponse.json(
        { error: "Certificado de plataforma no configurado — contactar soporte" },
        { status: 500 }
      )
    }
    return NextResponse.json({ error: "No se pudieron leer las credenciales" }, { status: 500 })
  }
  const input = mapVentaToEmitirInput(venta, items || [])

  // Número explícito y resultado incierto, para que un corte después del envío
  // nunca termine en una segunda factura (ver factura-ruta.ts).
  return emitirFacturaArca({
    organizationId: organizationId!,
    ventaId,
    total: venta.total,
    creds: resuelto.creds,
    provider: resuelto.provider,
    input,
  })
}
