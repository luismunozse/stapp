import { NextResponse } from "next/server"
import {
  requireAdminOrVendedor,
  hasInventarioAccess,
  resolveVendedoresHabilitados,
} from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { sucursalParaLectura } from "@/lib/sucursal"
import { hasPlanFeature } from "@/lib/subscriptions"
import { traerTodasOFallar } from "@/lib/supabase-paginar"
import { contextoCostoInventario, costoInventarioLocal } from "@/lib/reportes/costo-inventario"

export async function GET() {
  try {
    const { error, organizationId, role, session } = await requireAdminOrVendedor()
    if (error) return error

    const filtro = await sucursalParaLectura({ role, userSucursalId: session!.user.sucursalId ?? null })

    const hasFeature = await hasPlanFeature(organizationId!, "advanced_reports")
    if (!hasFeature) {
      return NextResponse.json(
        { error: "Este reporte requiere el plan Profesional", code: "FEATURE_REQUIRED", feature: "advanced_reports" },
        { status: 403 }
      )
    }

    // Obtener inventario actual
    // Paginado y sin tragarse el error (PostgREST corta en 1000 filas).
    const inventario = await traerTodasOFallar<any>(() =>
      supabaseAdmin
        .from("inventario")
        .select("id, nombre, codigo, stock, precio_compra, moneda")
        .eq("organization_id", organizationId!)
        .order("id")
    )

    if (inventario.length === 0) {
      return NextResponse.json({
        data: [],
        scope: "mixed",
        scopeNote: "Uso por sucursal; stock total de la organización",
      })
    }

    // Obtener uso de repuestos en los últimos 3 meses (branch-filtered via ordenes_servicio!inner)
    // Stock stays org-wide by design (inventory is organization-level)
    const tresAtras = new Date()
    tresAtras.setMonth(tresAtras.getMonth() - 3)

    const usoRepuestos = await traerTodasOFallar<any>(() => {
      let q = supabaseAdmin
        .from("repuestos_orden")
        .select(`
          inventario_id,
          cantidad,
          ordenes_servicio!inner (
            organization_id, sucursal_id,
            fecha_ingreso
          )
        `)
        .eq("ordenes_servicio.organization_id", organizationId!)
        .gte("ordenes_servicio.fecha_ingreso", tresAtras.toISOString())
        .order("id")
      if (!filtro.verTodas && filtro.sucursalId) {
        q = q.eq("ordenes_servicio.sucursal_id", filtro.sucursalId)
      }
      return q
    })

    // Calcular uso mensual promedio por repuesto
    const usoPorRepuesto: Record<string, number> = {}
    for (const r of usoRepuestos) {
      const id = r.inventario_id
      usoPorRepuesto[id] = (usoPorRepuesto[id] || 0) + r.cantidad
    }

    // precio_compra está en la moneda del ítem: el costo de reposición va en
    // moneda local (null si el ítem está en divisa y no hay cotización).
    const ctxCosto = await contextoCostoInventario(organizationId!, inventario)

    // costoReposicion es usoMensualPromedio * precio_compra y el promedio
    // viaja en la misma fila, así que expone el costo de compra por item por
    // división. Sigue la misma regla que inventario.precio_compra en el resto
    // de la app: un VENDEDOR sin el permiso de inventario no lo ve.
    const vendedoresHabilitados = role === "VENDEDOR"
      ? await resolveVendedoresHabilitados(organizationId!)
      : false
    const canViewCost = hasInventarioAccess(role, vendedoresHabilitados)

    const mesesAnalizados = 3
    const data = inventario.map((item) => {
      const usoTotal = usoPorRepuesto[item.id] || 0
      const usoMensual = usoTotal / mesesAnalizados
      const semanasHastaAgotamiento = usoMensual > 0
        ? Math.round((item.stock / (usoMensual / 4.33)) * 10) / 10
        : null

      let urgencia: "CRITICO" | "BAJO" | "NORMAL" | "SIN_USO"
      if (usoMensual === 0) urgencia = "SIN_USO"
      else if (semanasHastaAgotamiento !== null && semanasHastaAgotamiento <= 2) urgencia = "CRITICO"
      else if (semanasHastaAgotamiento !== null && semanasHastaAgotamiento <= 4) urgencia = "BAJO"
      else urgencia = "NORMAL"

      return {
        id: item.id,
        nombre: item.nombre,
        codigo: item.codigo,
        stockActual: item.stock,
        usoTotal,
        usoMensualPromedio: Math.round(usoMensual * 10) / 10,
        semanasHastaAgotamiento,
        urgencia,
        costoReposicion: canViewCost
          ? costoReposicion(usoMensual, costoInventarioLocal({ ...item, precio_compra: item.precio_compra ?? 0 }, ctxCosto))
          : null,
      }
    })
      .filter((d) => d.usoTotal > 0 || d.stockActual > 0)
      .sort((a, b) => {
        const urgenciaOrder = { CRITICO: 0, BAJO: 1, NORMAL: 2, SIN_USO: 3 }
        return urgenciaOrder[a.urgencia] - urgenciaOrder[b.urgencia]
      })

    return NextResponse.json({
      data,
      scope: "mixed",
      scopeNote: "Uso por sucursal; stock total de la organización",
    }, {
      headers: { "Cache-Control": "no-store" },
    })
  } catch (err) {
    console.error("Error en reporte prediccion-repuestos:", err)
    return NextResponse.json({ error: "Error interno" }, { status: 500 })
  }
}

/** Uso mensual × costo unitario local; null cuando el costo no tiene equivalente. */
function costoReposicion(usoMensual: number, costoUnitario: number | null): number | null {
  return costoUnitario === null ? null : Math.round(usoMensual * costoUnitario)
}
