import { NextResponse } from "next/server"
import { requirePosAccess } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { cargarPedidoParaVenta } from "@/lib/catalogo/pedido-para-venta"
import { isMissingColumnError } from "@/lib/db-errors"
import { resolverDestinoVenta, derivarLecturaVenta } from "@/lib/sucursal"

// GET - Carrito del POS armado con un pedido del catálogo. Las líneas llevan el
// precio que se le pasó al cliente y, como disponible, el stock libre más lo que
// el propio pedido tiene apartado (esa reserva se suelta al vender).
//
// El disponible se mide en el depósito desde el que vende el POS (igual que
// check-stock?scope=venta), no en el total de la org: si el pedido apartó stock
// de otra sucursal, la venta no lo puede tomar. Para esas líneas se informa en
// qué depósitos sí hay, así el cajero sabe qué transferir.
//
// Solo ADMIN, igual que convertir una cotización en venta: abrirlo al vendedor
// es un cambio de permisos que se decide aparte.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { error, organizationId, role, session } = await requirePosAccess()
  if (error) return error
  if (role !== "ADMIN") {
    return NextResponse.json({ error: "Solo un administrador puede cobrar pedidos del catálogo" }, { status: 403 })
  }

  try {
    const { id } = await params
    const resultado = await cargarPedidoParaVenta(organizationId!, id)
    if (!resultado.ok) return NextResponse.json({ error: resultado.error }, { status: resultado.status })
    const { pedido } = resultado

    const invIds = Array.from(new Set(pedido.items.map((i) => i.inventarioId).filter(Boolean))) as string[]
    const inventario = new Map<string, any>()
    const reservaPropia = new Map<string, number>()
    // Detalle por depósito: inventario_id → filas {deposito, stock, reservado}.
    const porDeposito = new Map<string, Array<{ depositoId: string; nombre: string; stock: number; reservado: number }>>()
    let depositoVenta: string | null = null
    if (invIds.length > 0) {
      const destino = await resolverDestinoVenta({
        role,
        organizationId: organizationId!,
        userSucursalId: session?.user?.sucursalId ?? null,
      })
      const lectura = derivarLecturaVenta(destino)
      depositoVenta = lectura.verTodas ? null : lectura.depositoId
      const { data: filasDep, error: depError } = await supabaseAdmin
        .from("inventario_depositos")
        .select("inventario_id, deposito_id, stock, stock_reservado, depositos (nombre)")
        .in("inventario_id", invIds)
      if (depError) throw depError
      for (const f of (filasDep ?? []) as any[]) {
        const lista = porDeposito.get(f.inventario_id) ?? []
        lista.push({
          depositoId: f.deposito_id,
          nombre: f.depositos?.nombre ?? "Depósito",
          stock: Number(f.stock) || 0,
          reservado: Number(f.stock_reservado) || 0,
        })
        porDeposito.set(f.inventario_id, lista)
      }

      // iva_tasa (migración 451): si la columna todavía no existe, se lee sin ella (= tasa del negocio).
      const COLUMNAS_INV = "id, codigo, nombre, stock, stock_reservado, precio_venta, trackea_series, dias_garantia_default, moneda, deleted_at"
      const leerInventario = (columnas: string) =>
        supabaseAdmin.from("inventario").select(columnas).eq("organization_id", organizationId!).in("id", invIds)
      const [lecturaInv, { data: reservas, error: resError }] = await Promise.all([
        leerInventario(`${COLUMNAS_INV}, iva_tasa`),
        supabaseAdmin.rpc("reserva_cotizacion_pendiente", { p_cotizacion_id: pedido.id }),
      ])
      const { data: filas, error: invError } = isMissingColumnError(lecturaInv.error)
        ? await leerInventario(COLUMNAS_INV)
        : lecturaInv
      if (invError) throw invError
      if (resError) throw resError
      for (const f of (filas ?? []) as unknown as Array<{ id: string }>) inventario.set(f.id, f)
      for (const r of (reservas ?? []) as Array<{ inventario_id: string; cantidad: number }>) {
        reservaPropia.set(r.inventario_id, Number(r.cantidad) || 0)
      }
    }

    const lineas = pedido.items.map((item) => {
      const inv = item.inventarioId ? inventario.get(item.inventarioId) : undefined
      if (!inv || inv.deleted_at) {
        // Producto solo del catálogo (o borrado del inventario): línea libre, no mueve stock.
        return {
          inventarioId: null,
          codigo: "",
          nombre: item.descripcion,
          cantidad: item.cantidad,
          precioUnitario: item.precioUnitario,
          stockDisponible: item.cantidad,
          stockEnOtrosDepositos: [],
          trackeaSeries: false,
          diasGarantiaDefault: null,
          moneda: null,
          precioListaDivisa: null,
          ivaTasa: null,
          descuento: item.descuento,
        }
      }
      const propia = reservaPropia.get(inv.id) ?? 0
      let disponible: number
      let stockEnOtrosDepositos: Array<{ deposito: string; disponible: number }> = []
      if (depositoVenta) {
        const filas = porDeposito.get(inv.id) ?? []
        const aca = filas.find((f) => f.depositoId === depositoVenta)
        // La reserva del pedido puede estar repartida entre depósitos: acá vuelve,
        // como mucho, lo que este depósito tiene reservado.
        disponible = aca ? aca.stock - aca.reservado + Math.min(propia, aca.reservado) : 0
        if (disponible < item.cantidad) {
          stockEnOtrosDepositos = filas
            .filter((f) => f.depositoId !== depositoVenta)
            .map((f) => ({ deposito: f.nombre, disponible: f.stock - f.reservado + Math.min(propia, f.reservado) }))
            .filter((f) => f.disponible > 0)
        }
      } else {
        disponible = (Number(inv.stock) || 0) - (Number(inv.stock_reservado) || 0) + propia
      }
      return {
        inventarioId: inv.id,
        codigo: inv.codigo ?? "",
        nombre: item.descripcion,
        cantidad: item.cantidad,
        precioUnitario: item.precioUnitario,
        stockDisponible: Math.max(0, disponible),
        stockEnOtrosDepositos,
        trackeaSeries: inv.trackea_series === true,
        diasGarantiaDefault: inv.dias_garantia_default ?? null,
        // En divisa el servidor cobra el precio de lista a la cotización del día:
        // el POS lo muestra así en vez de prometer el precio del pedido.
        moneda: inv.moneda ?? null,
        precioListaDivisa: inv.moneda ? Number(inv.precio_venta) || 0 : null,
        // Tasa de IVA del producto: el servidor cobra con ella, el POS la usa para mostrar el mismo total.
        ivaTasa: inv.iva_tasa != null ? Number(inv.iva_tasa) : null,
        descuento: item.descuento,
      }
    })

    return NextResponse.json({
      pedido: { id: pedido.id, numero: pedido.numero, estado: pedido.estado },
      cliente: pedido.cliente,
      descuentoGlobal: pedido.descuentoGlobal,
      cuponCodigo: pedido.cuponCodigo,
      lineas,
    })
  } catch (err) {
    console.error("Error armando el carrito del pedido:", err)
    return NextResponse.json({ error: "No se pudo cargar el pedido" }, { status: 500 })
  }
}
