"use client"

import { useState, useEffect, useRef } from "react"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ArrowLeft, Plus, Trash2 } from "lucide-react"
import { useCurrency } from "@/contexts/currency-context"
import { useModal } from "@/contexts/modal-context"
import { InventarioPicker, type ArticuloVinculado } from "./inventario-picker"
import { useMoneda } from "@/hooks/use-moneda"
import { precioOrdenCompraLocal } from "@/lib/ordenes-compra/precio-local"

interface OCItem {
  tempId: string
  descripcion: string
  cantidadPedida: number
  precioUnitario: number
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
  const [fechaEsperada, setFechaEsperada] = useState("")
  const [notas, setNotas] = useState("")
  const [items, setItems] = useState<OCItem[]>(
    initialItems?.map(i => ({ ...i, tempId: i.tempId || nextTempId() })) || []
  )
  const [loading, setLoading] = useState(false)
  const enviandoRef = useRef(false)
  // Raw editing strings for numeric inputs, keyed by `${tempId}:${field}`.
  // Lets the input show empty while a valid numeric value is still pushed into `items` for totals.
  const [numDrafts, setNumDrafts] = useState<Record<string, string>>({})
  const { formatPrice } = useCurrency()

  useEffect(() => {
    fetch("/api/proveedores").then(r => r.json()).then(d => setProveedores(d.data || d || []))
  }, [])

  const addItem = () => {
    setItems([...items, {
      tempId: nextTempId(),
      descripcion: "",
      cantidadPedida: 1,
      precioUnitario: 0,
    }])
  }

  const updateItem = (index: number, field: string, value: string | number) => {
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
    if (precioLocal != null) {
      setNumDrafts((prev) => {
        const next = { ...prev }
        delete next[`${actual.tempId}:precioUnitario`]
        return next
      })
    }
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

  // Updates the raw draft string (so the field can show empty) while pushing the parsed
  // numeric into `items` so live subtotals/total stay correct. Fallback preserves prior semantics.
  const updateNumericItem = (
    index: number,
    field: "cantidadPedida" | "precioUnitario",
    raw: string
  ) => {
    const tempId = items[index].tempId
    setNumDrafts((prev) => ({ ...prev, [`${tempId}:${field}`]: raw }))
    const parsed = field === "cantidadPedida"
      ? parseInt(raw, 10) || 1
      : parseFloat(raw) || 0
    updateItem(index, field, parsed)
  }

  const numValue = (item: OCItem, field: "cantidadPedida" | "precioUnitario") => {
    const draft = numDrafts[`${item.tempId}:${field}`]
    return draft !== undefined ? draft : String(item[field])
  }

  const total = items.reduce((sum, i) => sum + i.cantidadPedida * i.precioUnitario, 0)

  const handleSubmit = async () => {
    // Guard de doble envío con ref: `loading` recién deshabilita el botón en el
    // render siguiente, y un doble clic rápido creaba dos órdenes de compra.
    if (enviandoRef.current) return
    if (items.length === 0) { await showError("Agregá al menos un item"); return }
    const emptyDesc = items.some(i => !i.descripcion.trim())
    if (emptyDesc) { await showError("Completá la descripción de todos los ítems"); return }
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
            precioUnitario: i.precioUnitario,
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
            <Label>Proveedor</Label>
            <Select value={proveedorId} onValueChange={setProveedorId}>
              <SelectTrigger>
                <SelectValue placeholder="Seleccionar proveedor" />
              </SelectTrigger>
              <SelectContent>
                {proveedores.map((p: any) => (
                  <SelectItem key={p.id} value={p.id}>{p.nombre}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Fecha esperada</Label>
            <Input type="date" value={fechaEsperada} onChange={e => setFechaEsperada(e.target.value)} />
          </div>
          <div>
            <Label>Notas</Label>
            <Textarea value={notas} onChange={e => setNotas(e.target.value)} rows={1} placeholder="Notas internas..." />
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
              <table className="w-full text-sm">
                <thead className="bg-muted/50">
                  <tr>
                    <th className="text-left px-3 py-2 font-medium">Descripción</th>
                    <th className="text-center px-3 py-2 font-medium w-24">Cantidad</th>
                    <th className="text-right px-3 py-2 font-medium w-32">Costo unit.</th>
                    <th className="text-right px-3 py-2 font-medium w-28">Subtotal</th>
                    <th className="w-10"></th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item, idx) => (
                    <tr key={item.tempId} className="border-t">
                      <td className="px-3 py-2">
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
                      <td className="px-3 py-2">
                        <Input
                          type="number"
                          min={1}
                          value={numValue(item, "cantidadPedida")}
                          onChange={e => updateNumericItem(idx, "cantidadPedida", e.target.value)}
                          className="h-8 text-center"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          type="number"
                          min={0}
                          step="0.01"
                          value={numValue(item, "precioUnitario")}
                          onChange={e => updateNumericItem(idx, "precioUnitario", e.target.value)}
                          className="h-8 text-right"
                        />
                      </td>
                      <td className="px-3 py-2 text-right font-medium">
                        {formatPrice(item.cantidadPedida * item.precioUnitario)}
                      </td>
                      <td className="px-1 py-2">
                        <IconButton label="Quitar ítem" variant="ghost" className="h-7 w-7 text-destructive-text" onClick={() => removeItem(idx)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </IconButton>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t bg-muted/30">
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
