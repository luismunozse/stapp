import { describe, it, expect, vi } from "vitest"
import { render, screen, within, fireEvent } from "@testing-library/react"
import { DataTable, type Column } from "@/components/ui/data-table"

interface Fila {
  id: string
  codigo: string
}

const FILAS: Fila[] = [
  { id: "1", codigo: "CEL001" },
  { id: "2", codigo: "CEL002" },
]
const COLUMNAS: Column<Fila>[] = [
  { key: "codigo", header: "Código", sortable: true },
  { key: "id", header: "Interno" },
]

function montar(props: Partial<React.ComponentProps<typeof DataTable<Fila>>> = {}) {
  return render(<DataTable data={FILAS} columns={COLUMNAS} keyExtractor={(f) => f.id} {...props} />)
}

describe("DataTable accesible", () => {
  it("se ordena con el teclado y anuncia el orden", () => {
    const onSort = vi.fn()
    montar({ onSort, sortKey: "codigo", sortDirection: "desc" })

    const encabezado = screen.getByRole("columnheader", { name: "Código" })
    expect(encabezado).toHaveAttribute("aria-sort", "descending")
    expect(screen.getByRole("columnheader", { name: "Interno" })).not.toHaveAttribute("aria-sort")

    // Un <button> de verdad: el navegador lo activa con Enter y Espacio.
    const boton = within(encabezado).getByRole("button", { name: "Código" })
    expect(boton.tagName).toBe("BUTTON")
    fireEvent.click(boton)
    expect(onSort).toHaveBeenCalledTimes(1)
    expect(onSort).toHaveBeenCalledWith("codigo")
  })

  it("no ofrece ordenar si la lista no sabe ordenarse", () => {
    montar()

    const encabezado = screen.getByRole("columnheader", { name: "Código" })
    expect(within(encabezado).queryByRole("button")).toBeNull()
  })

  it("las casillas dicen qué seleccionan", () => {
    montar({ selectable: true, onSelectionChange: vi.fn(), rowLabel: (f) => `orden ${f.codigo}` })
    expect(screen.getByRole("checkbox", { name: "Seleccionar todas las filas" })).toBeInTheDocument()
    expect(screen.getByRole("checkbox", { name: "Seleccionar orden CEL001" })).toBeInTheDocument()
  })

  it("no marca 'todas' si lo elegido es de otra página", () => {
    const onSelectionChange = vi.fn()
    montar({ selectable: true, onSelectionChange, selectedKeys: ["8", "9"] })

    const todas = screen.getByRole("checkbox", { name: "Seleccionar todas las filas" })
    expect(todas).not.toBeChecked()
    fireEvent.click(todas)
    expect(onSelectionChange).toHaveBeenCalledWith(["1", "2"])
  })

  it("con algunas filas elegidas, 'todas' queda a medias", () => {
    montar({ selectable: true, onSelectionChange: vi.fn(), selectedKeys: ["1"] })
    const todas = screen.getByRole("checkbox", { name: "Seleccionar todas las filas" }) as HTMLInputElement
    expect(todas.indeterminate).toBe(true)
  })
})
