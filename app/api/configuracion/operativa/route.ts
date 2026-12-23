import { NextResponse } from "next/server"
import { requireAuth } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { getIvaGeneral } from "@/lib/countries"
import { resolveTerminologia } from "@/lib/terminologia"
import { canEmitirFacturaElectronica } from "@/lib/facturacion/access"
import { normalizeOrdenPapel } from "@/lib/orden-papel"
import { ivaPorProductoVisible, ivaTasaDelNegocio, tasasIvaDelNegocio } from "@/lib/inventario-iva"

/**
 * GET /api/configuracion/operativa — lo que cualquier usuario de la org necesita
 * para operar: moneda, zona horaria, país, régimen fiscal y garantía por defecto.
 *
 * GET /api/configuracion es solo ADMIN y el POS y el CurrencyProvider la usaban
 * para todos. Un VENDEDOR recibía 403 y el POS seguía como si la org fuera
 * EXENTA: con IVA aditivo cobraba $1.000 mientras el server esperaba $1.210 y
 * rechazaba la venta (o, con "paga después", cargaba la diferencia a la cuenta
 * del cliente sin que nadie la viera). Además veía ARS y hora de Buenos Aires
 * en orgs de otros países. Acá va solo configuración no sensible.
 */
export async function GET() {
  try {
    const { error, organizationId, role } = await requireAuth()
    if (error) return error

    // select("*"): columnas agregadas por migraciones distintas (229 fiscal,
    // 310 tasa por país); si alguna no corrió queda undefined en vez de tirar
    // la consulta entera.
    const { data: org, error: dbError } = await supabaseAdmin
      .from("organizations")
      .select("*")
      .eq("id", organizationId!)
      .single()

    if (dbError || !org) {
      return NextResponse.json({ error: "Organización no encontrada" }, { status: 404 })
    }

    // Solo se ofrece emitir cuando se PUEDE: ADMIN (requireAdmin en
    // /api/facturacion-electronica/emitir) y canEmitirFacturaElectronica
    // (plan + AR + toggle + credenciales, fail closed). Un fallo del chequeo
    // devuelve false: no tira abajo el resto de la configuración operativa.
    // /api/configuracion NO usa este gate a propósito: su formulario usa el
    // flag para mostrar el propio toggle.
    let facturacionElectronicaDisponible = false
    if (role === "ADMIN") {
      try {
        facturacionElectronicaDisponible = await canEmitirFacturaElectronica(organizationId!)
      } catch {
        facturacionElectronicaDisponible = false
      }
    }

    return NextResponse.json({
      nombreEmpresa: org.nombre_mostrar || org.nombre || "",
      moneda: org.moneda || "ARS",
      zonaHoraria: org.zona_horaria || "America/Argentina/Buenos_Aires",
      pais: org.pais || "AR",
      terminologia: resolveTerminologia(org.terminologia ?? null),
      // Rubro de la org (pack de lib/rubros). Decide, por ejemplo, que la agenda
      // de un taller automotor muestre el vehículo en vez del cliente.
      rubro: typeof org.rubro === "string" ? org.rubro : null,
      // Módulo de agenda prendido: ofrece "Agendar turno" desde un presupuesto.
      moduloAgenda: org.modulo_agenda === true,
      ivaRegimen: org.iva_regimen ?? "EXENTO",
      // NULL = sin tasa propia, usar la del país (migración 310).
      ivaTasa: org.iva_tasa ?? getIvaGeneral(org.pais),
      // Tasa efectiva del negocio y si tiene sentido cargar la tasa por producto (formulario de inventario).
      ivaTasaNegocio: ivaTasaDelNegocio(org),
      // Tasas que ofrece el selector de IVA de cada producto.
      ivaTasasNegocio: tasasIvaDelNegocio(org),
      ivaPorProductoVisible: await ivaPorProductoVisible(organizationId!, org.iva_regimen),
      redondeoEfectivo: org.redondeo_efectivo ?? 0,
      garantiaDiasDefault: org.garantia_dias_default ?? 30,
      // POS variants grouping (migration M3). Read as `!== false`: a NULL or a
      // missing column (select("*") leaves it undefined) means grouped.
      posAgrupaVariantes: org.pos_agrupa_variantes !== false,
      // Paper size of the printed order (migration orden_formato_papel). select("*") leaves a
      // missing column undefined; anything that is not a known size reads A4.
      ordenFormatoPapel: normalizeOrdenPapel(org.orden_formato_papel),
      // Estado físico obligatorio al crear una orden (migración 408). select("*") deja
      // la columna sin correr como undefined: se lee como false.
      danosRecepcionObligatorio: org.danos_recepcion_obligatorio === true,
      // Exigir caja abierta para vender (migración 450). El POS deshabilita Cobrar
      // sin caja; quien manda es POST /api/ventas. Columna ausente = apagado.
      posExigeCajaAbierta: org.pos_exige_caja_abierta === true,
      // Contar como ingreso solo los servicios (migración 457): el formulario de
      // presupuestos ofrece marcar cada renglón. Columna ausente = apagado.
      ingresosSoloServicios: org.ingresos_solo_servicios === true,
      facturacionElectronicaDisponible,
    })
  } catch (error) {
    console.error("Error fetching configuracion operativa:", error)
    return NextResponse.json({ error: "Error al obtener la configuración" }, { status: 500 })
  }
}
