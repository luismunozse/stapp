import { supabaseAdmin, STORAGE_BUCKETS, getPublicUrl } from "@/lib/supabase"
import { catalogoOrgHash } from "@/lib/account-deletion/storage"

/** Una foto sin pedido se conserva este tiempo: el cliente puede estar armando el carrito. */
const HORAS_GRACIA = 24
const PAGE = 1000
const CHUNK = 100

export interface ResultadoLimpieza {
  revisadas: number
  borradas: number
  errores: number
}

/**
 * Borra las fotos que el público subió desde el catálogo
 * ({orgHash}/cotizacion-publica/…) y que ningún pedido usa pasadas 24 h.
 * Antes quedaban para siempre: cualquiera podía llenar el bucket subiendo
 * fotos sin mandar nunca el pedido.
 *
 * Una foto se considera en uso si aparece en items_cotizacion.adjuntos.
 * Ante cualquier error de lectura no se borra nada de esa organización.
 */
export async function limpiarAdjuntosHuerfanos(ahora = new Date()): Promise<ResultadoLimpieza> {
  const res: ResultadoLimpieza = { revisadas: 0, borradas: 0, errores: 0 }
  const limite = ahora.getTime() - HORAS_GRACIA * 60 * 60 * 1000

  const { data: configs, error } = await supabaseAdmin.from("catalogo_config").select("organization_id")
  if (error) {
    console.error("[adjuntos-huerfanos] catalogo_config:", error.message)
    res.errores += 1
    return res
  }

  for (const { organization_id } of configs ?? []) {
    const carpeta = `${catalogoOrgHash(organization_id)}/cotizacion-publica`
    const { data: archivos, error: listErr } = await supabaseAdmin.storage
      .from(STORAGE_BUCKETS.CATALOGO)
      .list(carpeta, { limit: PAGE, sortBy: { column: "created_at", order: "asc" } })
    if (listErr) {
      console.error("[adjuntos-huerfanos] list:", listErr.message)
      res.errores += 1
      continue
    }

    const viejos = (archivos ?? []).filter((a) => {
      const creado = a.created_at ? Date.parse(a.created_at) : NaN
      return a.id && Number.isFinite(creado) && creado < limite
    })
    if (viejos.length === 0) continue
    res.revisadas += viejos.length

    const porUrl = new Map(viejos.map((a) => [getPublicUrl(STORAGE_BUCKETS.CATALOGO, `${carpeta}/${a.name}`), `${carpeta}/${a.name}`]))
    const urls = [...porUrl.keys()]
    const enUso = new Set<string>()
    let fallo = false
    for (let i = 0; i < urls.length; i += CHUNK) {
      const tanda = urls.slice(i, i + CHUNK)
      const { data: lineas, error: qErr } = await supabaseAdmin
        .from("items_cotizacion")
        .select("adjuntos")
        .overlaps("adjuntos", tanda)
      if (qErr) {
        console.error("[adjuntos-huerfanos] items_cotizacion:", qErr.message)
        fallo = true
        break
      }
      for (const l of lineas ?? []) for (const u of (l.adjuntos as string[] | null) ?? []) enUso.add(u)
    }
    if (fallo) {
      res.errores += 1
      continue
    }

    const borrar = urls.filter((u) => !enUso.has(u)).map((u) => porUrl.get(u)!)
    for (let i = 0; i < borrar.length; i += CHUNK) {
      const { error: rmErr } = await supabaseAdmin.storage.from(STORAGE_BUCKETS.CATALOGO).remove(borrar.slice(i, i + CHUNK))
      if (rmErr) {
        console.error("[adjuntos-huerfanos] remove:", rmErr.message)
        res.errores += 1
        break
      }
      res.borradas += Math.min(CHUNK, borrar.length - i)
    }
  }

  return res
}
