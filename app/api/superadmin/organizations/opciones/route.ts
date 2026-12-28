import { NextResponse } from "next/server"
import { requireSuperadmin } from "@/lib/superadmin-auth"
import { fetchAllRows } from "@/lib/fetch-all-rows"
import type { OrganizacionOpcion } from "@/types/superadmin"

/** Todos los talleres, para elegir uno en un filtro o en un envío. La lista paginada corta en 100. */
export async function GET() {
  try {
    const { error } = await requireSuperadmin()
    if (error) return error

    const filas = await fetchAllRows<Omit<OrganizacionOpcion, "archivada"> & { deleted_at: string | null }>(
      "organizations",
      "id, nombre, slug, activo, deleted_at",
      (q) => q.neq("slug", "superadmin"),
      [{ column: "nombre" }]
    )
    const organizations: OrganizacionOpcion[] = filas.map(({ deleted_at, ...org }) => ({ ...org, archivada: !!deleted_at }))
    return NextResponse.json({ organizations })
  } catch (error) {
    console.error("Error fetching organization options:", error)
    return NextResponse.json({ error: "Error al obtener los talleres" }, { status: 500 })
  }
}
