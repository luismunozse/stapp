import { NextResponse } from "next/server"
import { accesoAlRespaldo } from "@/lib/account-deletion/export-acceso"
import { listarArchivos, partirEnPartes, type ArchivoTaller } from "@/lib/account-deletion/export-archivos"

// Mismo valor en vercel.json (el glob de app/api/** limita a 30 s).
export const maxDuration = 60
export const dynamic = "force-dynamic"
export const runtime = "nodejs"

const pesar = (archivos: ArchivoTaller[]) => archivos.reduce((total, a) => total + a.bytes, 0)

// GET /api/account/export/archivos — en cuántas partes se descargan las fotos,
// firmas y archivos del taller. Solo ADMIN.
export async function GET() {
  const { error, acceso } = await accesoAlRespaldo()
  if (error) return error

  try {
    const archivos = await listarArchivos(acceso.org.id)
    return NextResponse.json(
      {
        archivos: archivos.length,
        bytes: pesar(archivos),
        partes: partirEnPartes(archivos).map((p, i) => ({ n: i + 1, archivos: p.length, bytes: pesar(p) })),
      },
      { headers: { "Cache-Control": "no-store" } }
    )
  } catch (err) {
    console.error("[account/export/archivos]", err)
    return NextResponse.json({ error: "No pudimos leer la lista de archivos" }, { status: 500 })
  }
}
