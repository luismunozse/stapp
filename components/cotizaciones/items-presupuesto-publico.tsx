import { formatMontoPublico } from "@/lib/monto-publico"

export interface ItemPresupuestoPublico {
  id: string
  descripcion: string
  cantidad: number
  precioUnitario: number
  subtotal: number
  unidad?: string
  descuentoTipo?: string
  descuentoValor?: number
  tipoRepuesto?: string
}

const TIPO_REPUESTO: Record<string, string> = {
  ORIGINAL: "Repuesto original",
  ALTERNATIVO: "Repuesto alternativo",
  RECICLADO: "Repuesto reciclado",
}

/**
 * Ítems del presupuesto que ve el cliente. En el celular los montos de cinco
 * columnas no entran: va una lista con la descripción arriba y "cantidad ×
 * precio" y el total abajo. Desde `sm`, tabla.
 */
export function ItemsPresupuestoPublico({ items, moneda }: { items: ItemPresupuestoPublico[]; moneda?: string | null }) {
  const fmt = (v: number) => formatMontoPublico(v, moneda)
  const conDescuento = items.some((i) => (i.descuentoValor || 0) > 0)

  const filas = items.map((item) => {
    const descuento = item.descuentoValor || 0
    return {
      ...item,
      detalle: [TIPO_REPUESTO[item.tipoRepuesto || ""], item.unidad && item.unidad !== "Unidad" ? item.unidad : null]
        .filter(Boolean)
        .join(" · "),
      bruto: descuento > 0 ? fmt(item.cantidad * item.precioUnitario) : null,
      descuento: descuento > 0 ? (item.descuentoTipo === "fijo" ? `-${fmt(descuento)}` : `-${descuento}%`) : null,
    }
  })

  return (
    <>
      <ul className="divide-y sm:hidden">
        {filas.map((item) => (
          <li key={item.id} className="py-3 first:pt-0">
            <p className="font-medium break-words">{item.descripcion}</p>
            {item.detalle && <p className="text-sm text-muted-foreground">{item.detalle}</p>}
            <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="text-sm text-muted-foreground tabular-nums">
                {item.cantidad} × {fmt(item.precioUnitario)}
                {item.descuento && ` (${item.descuento})`}
              </span>
              <span className="ml-auto font-semibold tabular-nums whitespace-nowrap">{fmt(item.subtotal)}</span>
            </div>
          </li>
        ))}
      </ul>

      <table className="hidden w-full text-sm sm:table">
        <thead>
          <tr className="border-b text-xs text-muted-foreground">
            <th scope="col" className="pb-2 text-left font-medium">Descripción</th>
            <th scope="col" className="pb-2 px-2 text-center font-medium">Cant.</th>
            <th scope="col" className="pb-2 px-2 text-right font-medium">P. unit.</th>
            {conDescuento && <th scope="col" className="pb-2 px-2 text-center font-medium">Dto.</th>}
            <th scope="col" className="pb-2 pl-2 text-right font-medium">Subtotal</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {filas.map((item) => (
            <tr key={item.id} className="align-top">
              <td className="py-2.5 pr-2 break-words">
                {item.descripcion}
                {item.detalle && <span className="block text-xs text-muted-foreground">{item.detalle}</span>}
              </td>
              <td className="py-2.5 px-2 text-center tabular-nums">{item.cantidad}</td>
              <td className="py-2.5 px-2 text-right tabular-nums whitespace-nowrap">{fmt(item.precioUnitario)}</td>
              {conDescuento && (
                <td className="py-2.5 px-2 text-center text-xs text-muted-foreground whitespace-nowrap">{item.descuento || "-"}</td>
              )}
              <td className="py-2.5 pl-2 text-right font-medium tabular-nums whitespace-nowrap">
                {item.bruto && (
                  <span className="mr-1 text-xs font-normal text-muted-foreground line-through">{item.bruto}</span>
                )}
                {fmt(item.subtotal)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}
