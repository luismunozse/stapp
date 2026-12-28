import { accesoAlRespaldo, auditarRespaldo, respuestaZip } from "@/lib/account-deletion/export-acceso"
import { buildOrganizationExportStream } from "@/lib/account-deletion/export-organization"

// El respaldo puede tardar: los PDFs se bajan del proveedor. Ver también la
// entrada de esta ruta en vercel.json (el glob de app/api/** limita a 30 s).
export const maxDuration = 60
export const dynamic = "force-dynamic"
export const runtime = "nodejs"

// GET /api/account/export — ZIP con las planillas del taller. Solo ADMIN. Las
// fotos y los archivos van aparte, en /api/account/export/archivos.
// Si una lectura falla a mitad del stream, la descarga se corta (ZIP truncado):
// es deliberado, no se bufferea el ZIP entero.
export async function GET() {
  const { error, acceso } = await accesoAlRespaldo()
  if (error) return error

  await auditarRespaldo(acceso)
  return respuestaZip(buildOrganizationExportStream(acceso.org), "respaldo", acceso.org.slug)
}
