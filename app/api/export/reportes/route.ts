import { NextResponse } from "next/server"
import { requireAuth } from "@/lib/auth-utils"
import { hasPlanFeature } from "@/lib/subscriptions"

export async function GET(request: Request) {
  try {
    const { error, organizationId } = await requireAuth()
    if (error) return error

    const hasFeature = await hasPlanFeature(organizationId!, "data_export")
    if (!hasFeature) {
      return NextResponse.json(
        { error: "La exportación de reportes requiere el plan Profesional", code: "FEATURE_REQUIRED", feature: "data_export" },
        { status: 403 }
      )
    }

    const { searchParams } = new URL(request.url)
    const type = searchParams.get("type")

    if (!type) {
      return NextResponse.json({ error: "type es requerido" }, { status: 400 })
    }

    // Validar `type` para evitar SSRF/path-traversal: se interpola en la URL
    // interna que se fetchea con la cookie del usuario. Sin esto, `type=../cron/x`
    // alcanzaría otros endpoints internos. Solo permitimos slugs simples.
    if (!/^[a-z0-9-]+$/i.test(type)) {
      return NextResponse.json({ error: "type inválido" }, { status: 400 })
    }

    // Fetch the report data from the corresponding endpoint
    const baseUrl = new URL(request.url).origin
    const reportUrl = `${baseUrl}/api/reportes/${type}`

    const reportRes = await fetch(reportUrl, {
      headers: {
        cookie: request.headers.get("cookie") || "",
      },
    })

    if (!reportRes.ok) {
      return NextResponse.json(
        { error: "Error al obtener datos del reporte" },
        { status: 500 }
      )
    }

    const data = await reportRes.json()

    return new NextResponse(jsonToCsv(data), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="reporte-${type}-${new Date().toISOString().split("T")[0]}.csv"`,
      },
    })
  } catch (err) {
    console.error("Error exporting report:", err)
    return NextResponse.json({ error: "Error interno" }, { status: 500 })
  }
}

function jsonToCsv(data: unknown): string {
  if (Array.isArray(data)) {
    if (data.length === 0) return ""
    const headers = Object.keys(data[0])
    const rows = data.map((row) =>
      headers.map((h) => {
        const val = (row as Record<string, unknown>)[h]
        const str = val === null || val === undefined ? "" : String(val)
        // Mitiga formula injection antes de escapar para CSV.
        const safe = /^[=+\-@\t\r]/.test(str) ? "'" + str : str
        return safe.includes(",") || safe.includes('"') || safe.includes("\n")
          ? `"${safe.replace(/"/g, '""')}"`
          : safe
      }).join(",")
    )
    return [headers.join(","), ...rows].join("\n")
  }

  // If data is an object with nested arrays, try to flatten
  if (typeof data === "object" && data !== null) {
    const obj = data as Record<string, unknown>
    // Look for the first array property
    for (const key of Object.keys(obj)) {
      if (Array.isArray(obj[key])) {
        return jsonToCsv(obj[key])
      }
    }
    // Single object: convert to key-value CSV
    const entries = Object.entries(obj)
    return entries.map(([k, v]) => `${k},${v}`).join("\n")
  }

  return String(data)
}
