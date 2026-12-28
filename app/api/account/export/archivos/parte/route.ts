import { NextResponse, type NextRequest } from "next/server"
import { accesoAlRespaldo, auditarRespaldo, respuestaZip } from "@/lib/account-deletion/export-acceso"
import { buildArchivosStream, listarArchivos, partirEnPartes } from "@/lib/account-deletion/export-archivos"

// La función sigue viva hasta que el navegador termina de bajar: con 60 s, una
// conexión de 10 Mbps cortaría una parte de 100 MB. Mismo valor en vercel.json.
// Tiene que ser menor que GRACIA_CONCILIACION_MS (5 min), ver facturacion/arca.
export const maxDuration = 240
export const dynamic = "force-dynamic"
export const runtime = "nodejs"

// GET /api/account/export/archivos/parte?n=2 — ZIP de una parte. Solo ADMIN.
export async function GET(request: NextRequest) {
  const { error, acceso } = await accesoAlRespaldo()
  if (error) return error

  const pedida = new URL(request.url).searchParams.get("n") ?? ""
  try {
    const partes = partirEnPartes(await listarArchivos(acceso.org.id))
    const parte = /^\d+$/.test(pedida) ? partes[Number(pedida) - 1] : undefined
    if (!parte) return NextResponse.json({ error: "Esa parte no existe" }, { status: 404 })

    const cual = `${Number(pedida)} de ${partes.length}`
    await auditarRespaldo(acceso, { parte: cual })
    return respuestaZip(buildArchivosStream(parte), "fotos", acceso.org.slug, `parte-${cual.replaceAll(" ", "-")}`)
  } catch (err) {
    console.error("[account/export/archivos/parte]", err)
    return NextResponse.json({ error: "No pudimos leer la lista de archivos" }, { status: 500 })
  }
}
