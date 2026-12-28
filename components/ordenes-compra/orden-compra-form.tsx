"use client"

import { useState, useEffect, useRef } from "react"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import { Input } from "@/components/ui/input"
import { MoneyInput } from "@/components/ui/money-input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ArrowLeft, Plus, Trash2 } from "lucide-react"
import { useCurrency } from "@/contexts/currency-context"
import { useModal } from "@/contexts/modal-context"
import { InventarioPicker, type ArticuloVinculado } from "./inventario-picker"
import { useMoneda } from "@/hooks/use-moneda"
import { AvisoFallo } from "@/components/ventas/aviso-fallo"
import { leerApi } from "@/lib/pedir-api"
import { precioOrdenCompraLocal } from "@/lib/ordenes-compra/precio-local"

interface OCItem {
  tempId: string
  descripcion: string
  cantidadPedida: number
  /** null = vacío (se guarda 0); NaN = mal escrito, no deja crear la orden. */
  precioUnitario: number | null
  // Optional: when coming from inventory (e.g. "Generar OC") or linked from the picker
  inventarioId?: string
  codigo?: string
  nombreArticulo?: string
}

interface Props {
  onClose: () => void
  onCreated: () => void
  initialItems?: OCItem[]
  initialProveedorId?: string | null
}

let tempIdCounter = 0
function nextTempId() {
  return `tmp-${++tempIdCounter}-${Date.now()}`
}

export function OrdenCompraForm({ onClose, onCreated, initialItems, initialProveedorId }: Props) {
  const { showError } = useModal()
  const { config: configMoneda, tipoCambio } = useMoneda()
  const [proveedorId, setProveedorId] = useState<string>(initialProveedorId || "")
  const [proveedores, setProveedores] = useState<any[]>([])
  const [proveedoresFallo, setProveedoresFallo] = useState(false)
  const [proveedoresIntento, setProveedoresIntento] = useState(0)
  const [fechaEsperada, setFechaEsperada] = useState("")
  const [notas, setNotas] = useState("")
  const [items, setItems] = useState<OCItem[]>(
    initialItems?.map(i => ({ ...i, tempId: i.tempId || nextTempId() })) || []
  )
  const [loading, setLoading] = useState(false)
  const enviandoRef = useRef(false)
  // Texto de la cantidad mientras se edita, por tempId: deja el campo vacío sin
  // que el subtotal pierda un número válido.
  const [cantidadDrafts, setCantidadDrafts] = useState<Record<string, string>>({})
  const { formatPrice } = useCurrency()

  useEffect(() => {
    leerApi("/api/proveedores")
      .then((d) => {
        setProveedores(d.data || d || [])
        setProveedoresFallo(false)
      })
      .catch(() => setProveedoresFallo(true))
  }, [proveedoresIntento])

  const addItem = () => {
    setItems([...items, {
      tempId: nextTempId(),
      descripcion: "",
      cantidadPedida: 1,
      precioUnitario: null,
    }])
  }

  const updateItem = (index: number, field: string, value: string | number | null) => {
    const newItems = [...items]
    newItems[index] = { ...newItems[index], [field]: value }
    setItems(newItems)
  }

  const removeItem = (index: number) => {
    setItems(items.filter((_, i) => i !== index))
  }

  // Vincular pisa la descripción con el nombre del artículo para que la OC y el
  // inventario digan lo mismo, y trae el costo de compra como precio del ítem.
  // Si el rol no ve costos, precioCompra viene null y se respeta lo cargado.
  // La OC va en moneda local: el costo de un artículo en USD/EUR se pasa a la
  // cotización de hoy; sin cotización no se precarga nada (antes entraba el
  // número en divisa como si fueran pesos).
  const vincularArticulo = (index: number, articulo: ArticuloVinculado) => {
    const newItems = [...items]
    const actual = newItems[index]
    const precioLocal = precioOrdenCompraLocal(articulo.precioCompra, articulo.moneda, configMoneda, tipoCambio)
    newItems[index] = {
      ...actual,
      descripcion: articulo.nombre,
      inventarioId: articulo.id,
      codigo: articulo.codigo,
      nombreArticulo: articulo.nombre,
      precioUnitario: precioLocal != null ? precioLocal : actual.precioUnitario,
    }
    setItems(newItems)
  }

  // Desvincular deja la descripción: se escribió para pedir ese producto y
  // sigue siendo válida como texto libre.
  const desvincularArticulo = (index: number) => {
    const newItems = [...items]
    newItems[index] = {
      ...newItems[index],
      inventarioId: undefined,
      codigo: undefined,
      nombreArticulo: undefined,
    }
    setItems(newItems)
  }

  const cambiarCantidad = (index: number, raw: string) => {
    setCantidadDrafts((prev) => ({ ...prev, [items[index].tempId]: raw }))
    updateItem(index, "cantidadPedida", parseInt(raw, 10) || 1)
  }

  const subtotal = (i: OCItem) => i.cantidadPedida * (i.precioUnitario || 0)
  const total = items.reduce((sum, i) => sum + subtotal(i), 0)

  const handleSubmit = async () => {
    // Guard de doble envío con ref: `loading` recién deshabilita el botón en el
    // render siguiente, y un doble clic rápido creaba dos órdenes de compra.
    if (enviandoRef.current) return
    if (items.length === 0) { await showError("Agregá al menos un ítem"); return }
    const emptyDesc = items.some(i => !i.descripcion.trim())
    if (emptyDesc) { await showError("Completá la descripción de todos los ítems"); return }
    if (items.some(i => Number.isNaN(i.precioUnitario))) {
      await showError("Hay un costo mal escrito: está marcado en rojo.")
      return
    }
    if (enviandoRef.current) return

    enviandoRef.current = true
    setLoading(true)
    try {
      const res = await fetch("/api/ordenes-compra", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          proveedorId: proveedorId || null,
          fechaRecepcionEsperada: fechaEsperada || null,
          notas: notas || null,
          items: items.map(i => ({
            descripcion: i.descripcion,
            cantidadPedida: i.cantidadPedida,
            precioUnitario: i.precioUnitario ?? 0,
            inventarioId: i.inventarioId || null,
          })),
        }),
      })
      if (!res.ok) {
        const err = await res.json()
        await showError(err.error || "Error al crear OC")
        return
      }
      onCreated()
    } catch {
      await showError("Error al crear orden de compra")
    } finally {
      enviandoRef.current = false
      setLoading(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-3">
          <IconButton label="Volver" variant="ghost" onClick={onClose}>
            <ArrowLeft className="h-4 w-4" />
          </IconButton>
          <CardTitle>Nueva orden de compra</CardTitle>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        {/* Header fields */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <Label htmlFor="oc-proveedor">Proveedor</Label>
            <Select value={proveedorId} onValueChange={setProveedorId}>
              <SelectTrigger id="oc-proveedor">
                <SelectValue placeholder="Seleccionar proveedor" />
              </SelectTrigger>
              <SelectContent>
                {proveedores.map((p: any) => (
                  <SelectItem key={p.id} value={p.id}>{p.nombre}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {proveedoresFallo && (
              <AvisoFallo onReintentar={() => setProveedoresIntento((n) => n + 1)} className="mt-1">
                No pudimos cargar los proveedores.
              </AvisoFallo>
            )}
          </div>
          <div>
            <Label htmlFor="oc-fecha">Fecha esperada</Label>
            <Input id="oc-fecha" type="date" value={fechaEsperada} onChange={e => setFechaEsperada(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="oc-notas">Notas</Label>
            <Textarea id="oc-notas" value={notas} onChange={e => setNotas(e.target.value)} rows={1} placeholder="Notas internas..." />
          </div>
        </div>

        {/* Items table */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <Label>Ítems</Label>
            <Button variant="outline" size="sm" onClick={addItem}>
              <Plus className="mr-1 h-3.5 w-3.5" /> Agregar ítem
            </Button>
          </div>

          {items.length === 0 ? (
            <div className="border rounded-lg p-8 text-center text-muted-foreground">
              <p className="text-sm">No hay ítems. Agregá los productos que querés pedir.</p>
              <Button variant="outline" size="sm" className="mt-3" onClick={addItem}>
                <Plus className="mr-1 h-3.5 w-3.5" /> Agregar ítem
              </Button>
            </div>
          ) : (
            <div className="border rounded-lg overflow-hidden">
              {/* En el celular cada ítem se apila: en cinco columnas se cortaban Subtotal y Quitar. */}
              <table className="w-full text-sm max-sm:block">
                <thead className="bg-muted/50 max-sm:hidden">
                  <tr>
                    <th className="text-left px-3 py-2 font-medium">Descripción</th>
                    <th className="text-center px-3 py-2 font-medium w-24">Cantidad</th>
                    <th className="text-right px-3 py-2 font-medium w-32">Costo unit.</th>
                    <th className="text-right px-3 py-2 font-medium w-28">Subtotal</th>
                    <th className="w-10"></th>
                  </tr>
                </thead>
                <tbody className="max-sm:block">
                  {items.map((item, idx) => (
                    <tr
                      key={item.tempId}
                      className="border-t max-sm:grid max-sm:grid-cols-[5rem_1fr_auto] max-sm:items-end max-sm:py-2 max-sm:first:border-t-0"
                    >
                      <td className="px-3 py-2 max-sm:col-span-3 max-sm:py-1">
                        <InventarioPicker
                          descripcion={item.descripcion}
                          vinculado={
                            item.inventarioId
                              ? {
                                  id: item.inventarioId,
                                  codigo: item.codigo || "",
                                  nombre: item.nombreArticulo || item.descripcion,
                                }
                              : null
                          }
                          onDescripcionChange={(v) => updateItem(idx, "descripcion", v)}
                          onVincular={(art) => vincularArticulo(idx, art)}
                          onDesvincular={() => desvincularArticulo(idx)}
                        />
                      </td>
                      <td className="px-3 py-2 max-sm:pr-0">
                        <span className="block text-xs text-muted-foreground sm:hidden" aria-hidden="true">Cantidad</span>
                        <Input
                          type="number"
                          inputMode="numeric"
                          min={1}
                          value={cantidadDrafts[item.tempId] ?? String(item.cantidadPedida)}
                          onChange={e => cambiarCantidad(idx, e.target.value)}
                          aria-label={`Cantidad del ítem ${idx + 1}`}
                          className="h-8 text-center"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <span className="block text-xs text-muted-foreground sm:hidden" aria-hidden="true">Costo unit.</span>
                        <MoneyInput
                          value={Number.isNaN(item.precioUnitario) ? null : item.precioUnitario}
                          onValueChange={(v, info) => updateItem(idx, "precioUnitario", info.invalido ? NaN : v)}
                          aria-label={`Costo unitario del ítem ${idx + 1}`}
                          className="h-8 text-right"
                        />
                      </td>
                      <td className="px-3 py-2 text-right font-medium max-sm:col-span-3 max-sm:row-start-3 max-sm:pt-0">
                        <span className="mr-1 text-xs font-normal text-muted-foreground sm:hidden" aria-hidden="true">Subtotal</span>
                        {formatPrice(subtotal(item))}
                      </td>
                      <td className="px-1 py-2">
                        <IconButton label="Quitar ítem" variant="ghost" className="h-7 w-7 text-destructive-text" onClick={() => removeItem(idx)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </IconButton>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="max-sm:block">
                  <tr className="border-t bg-muted/30 max-sm:flex max-sm:justify-between">
                    <td colSpan={3} className="px-3 py-2 text-right font-medium">Total</td>
                    <td className="px-3 py-2 text-right font-bold">{formatPrice(total)}</td>
                    <td></td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="flex justify-end gap-3">
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button onClick={handleSubmit} disabled={loading || items.length === 0}>
            {loading ? "Creando..." : "Crear OC"}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
