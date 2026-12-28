"use client"

import * as React from "react"
import {
  ChevronDown,
  ChevronUp,
  ChevronsUpDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  FileX,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "./button"
import { IconButton } from "./icon-button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select"
import { DatePicker } from "./date-picker"
import { SkeletonTable } from "./skeleton"
import { EmptyState } from "./empty-state"
import { useListaAnimada } from "@/hooks/use-lista-animada"

// Controles que, al tocarse, tienen su propia acción: el click NO es "abrir la
// fila". Antes cada lista lo resolvía por su cuenta con stopPropagation botón
// por botón, así que el agujero volvía con cada botón nuevo.
const CONTROLES_INTERACTIVOS = [
  "button",
  "a[href]",
  "input",
  "select",
  "textarea",
  "label",
  '[role="button"]',
  '[role="checkbox"]',
  '[role="menuitem"]',
  '[role="menuitemcheckbox"]',
  '[role="menuitemradio"]',
  '[role="option"]',
  '[role="switch"]',
  '[role="tab"]',
  "[data-no-row-click]",
].join(",")

function naceDeControlInteractivo(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return !!target.closest(CONTROLES_INTERACTIVOS)
}

// Types
export interface Column<T> {
  key: string
  header: string
  sortable?: boolean
  className?: string
  headerClassName?: string
  render?: (item: T) => React.ReactNode
  // Responsive: ocultar columna en ciertos breakpoints
  hideOnMobile?: boolean // Oculta en < sm
  hideOnTablet?: boolean // Oculta en < md
}

export interface DataTableProps<T> {
  data: T[]
  columns: Column<T>[]
  keyExtractor: (item: T) => string
  loading?: boolean
  emptyMessage?: string
  /** Botón del estado vacío, por ejemplo "Limpiar filtros". */
  emptyAction?: { label: string; onClick: () => void }
  // Sorting
  sortKey?: string
  sortDirection?: "asc" | "desc"
  onSort?: (key: string) => void
  // Pagination
  pagination?: {
    page: number
    pageSize: number
    total: number
    onPageChange: (page: number) => void
    onPageSizeChange?: (size: number) => void
    pageSizeOptions?: number[]
  }
  // Row actions
  /**
   * Se dispara al tocar una fila. Los clicks que nacen de un control
   * interactivo de la fila (botones de acción, links, inputs) NO lo disparan:
   * ver `naceDeControlInteractivo`. Para excluir una zona que no es un control,
   * marcarla con `data-no-row-click`.
   *
   * Es un atajo para el mouse: una fila no recibe foco. Si abre otra pantalla,
   * el dato que la identifica va en un `EnlaceFila`; si no, hace falta un botón.
   */
  onRowClick?: (item: T) => void
  rowClassName?: (item: T) => string
  // Selection
  selectable?: boolean
  selectedKeys?: string[]
  onSelectionChange?: (keys: string[]) => void
  /** Cómo nombrar una fila al elegirla ("orden CEL082"). Lo lee el lector de pantalla. */
  rowLabel?: (item: T) => string
  // Expandable rows
  renderExpandedRow?: (item: T) => React.ReactNode | null
  expandedKeys?: Set<string>
  // Usa padding reducido por celda (ideal para tablas anchas con muchas columnas)
  compact?: boolean
  // Render alternativo en móvil (<sm): en vez de scroll horizontal de la tabla,
  // muestra una pila de tarjetas. La tabla queda oculta en móvil. Si no se
  // provee, se mantiene el comportamiento clásico (tabla con scroll-x).
  renderMobileCard?: (item: T) => React.ReactNode
}

const EMPTY_KEYS: string[] = []

export function DataTable<T>({
  data,
  columns,
  keyExtractor,
  loading = false,
  emptyMessage = "No hay datos para mostrar",
  emptyAction,
  sortKey,
  sortDirection,
  onSort,
  pagination,
  onRowClick,
  rowClassName,
  selectable,
  selectedKeys = EMPTY_KEYS,
  onSelectionChange,
  rowLabel,
  renderExpandedRow,
  expandedKeys,
  compact = false,
  renderMobileCard,
}: DataTableProps<T>) {
  const cellPad = compact ? "px-2 py-2" : "px-4 py-3"
  // Scroll shadow: detect if table is scrollable and show right-edge gradient
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const [canScrollRight, setCanScrollRight] = React.useState(false)

  React.useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const check = () => {
      setCanScrollRight(el.scrollWidth - el.scrollLeft - el.clientWidth > 1)
    }
    check()
    el.addEventListener("scroll", check, { passive: true })
    const ro = new ResizeObserver(check)
    ro.observe(el)
    return () => { el.removeEventListener("scroll", check); ro.disconnect() }
  }, [data, columns])

  const filasRef = React.useRef<HTMLTableSectionElement>(null)
  const tarjetasRef = React.useRef<HTMLDivElement>(null)
  const idsVisibles = loading ? EMPTY_KEYS : data.map(keyExtractor)
  useListaAnimada(filasRef, idsVisibles)
  useListaAnimada(tarjetasRef, idsVisibles)

  const handleSort = (key: string) => {
    if (onSort) {
      onSort(key)
    }
  }

  // Contra las filas que se ven: comparar cantidades daba "todas" cuando lo
  // elegido era de otra página.
  const elegidasVisibles = data.filter((item) => selectedKeys.includes(keyExtractor(item))).length
  const todasElegidas = data.length > 0 && elegidasVisibles === data.length

  const handleSelectAll = () => {
    if (!onSelectionChange) return
    if (todasElegidas) {
      onSelectionChange([])
    } else {
      onSelectionChange(data.map(keyExtractor))
    }
  }

  const handleSelectRow = (key: string) => {
    if (!onSelectionChange) return
    if (selectedKeys.includes(key)) {
      onSelectionChange(selectedKeys.filter((k) => k !== key))
    } else {
      onSelectionChange([...selectedKeys, key])
    }
  }

  const renderSortIcon = (key: string) => {
    if (sortKey !== key) {
      return <ChevronsUpDown aria-hidden="true" className="h-4 w-4 text-muted-foreground/50" />
    }
    return sortDirection === "asc" ? (
      <ChevronUp aria-hidden="true" className="h-4 w-4" />
    ) : (
      <ChevronDown aria-hidden="true" className="h-4 w-4" />
    )
  }

  return (
    <div className="space-y-4">
      {/* Móvil: pila de tarjetas (evita scroll horizontal de la tabla) */}
      {renderMobileCard && (
        <div ref={tarjetasRef} className="sm:hidden space-y-2">
          {loading ? (
            Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="rounded-lg border bg-card p-4 animate-pulse space-y-2">
                <div className="h-4 w-1/3 rounded bg-muted" />
                <div className="h-3 w-2/3 rounded bg-muted" />
                <div className="h-3 w-1/2 rounded bg-muted" />
              </div>
            ))
          ) : data.length === 0 ? (
            <div className="rounded-lg border bg-card">
              <EmptyState
                icon={FileX}
                title={emptyMessage}
                description={emptyAction ? undefined : "Probá ajustar los filtros o creá un nuevo registro"}
                action={emptyAction}
              />
            </div>
          ) : (
            data.map((item) => {
              const key = keyExtractor(item)
              return (
                // El toque en la tarjeta es un atajo: adentro va un EnlaceFila o un botón.
                // eslint-disable-next-line jsx-a11y/click-events-have-key-events
                <div
                  key={key}
                  onClick={(e) => {
                    if (naceDeControlInteractivo(e.target)) return
                    onRowClick?.(item)
                  }}
                  className={cn(
                    "rounded-lg border bg-card p-4 transition-transform",
                    onRowClick && "cursor-pointer active:scale-[0.99] active:duration-0 active:bg-muted/40",
                    selectedKeys.includes(key) && "ring-1 ring-primary/40 bg-primary/5",
                    rowClassName?.(item)
                  )}
                >
                  {renderMobileCard(item)}
                </div>
              )
            })
          )}
        </div>
      )}

      <div className={cn(
        "rounded-lg border bg-card overflow-hidden relative",
        renderMobileCard && "hidden sm:block"
      )}>
        {/* Scroll shadow: visible gradient on right edge when content overflows */}
        <div
          className={cn(
            "pointer-events-none absolute right-0 top-0 bottom-0 w-8 bg-gradient-to-l from-card to-transparent z-10 transition-opacity duration-200",
            canScrollRight ? "opacity-100" : "opacity-0"
          )}
          aria-hidden="true"
        />
        <div ref={scrollRef} className="overflow-x-auto scroll-smooth">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-background">
              <tr className="border-b bg-muted/50">
                {selectable && (
                  <th className={cn("w-12 text-left", cellPad)}>
                    <input
                      type="checkbox"
                      aria-label="Seleccionar todas las filas"
                      checked={todasElegidas}
                      ref={(el) => {
                        if (el) el.indeterminate = elegidasVisibles > 0 && !todasElegidas
                      }}
                      onChange={handleSelectAll}
                      className="h-4 w-4 rounded border-input"
                    />
                  </th>
                )}
                {columns.map((column) => (
                  <th
                    key={column.key}
                    aria-sort={
                      column.sortable && sortKey === column.key
                        ? sortDirection === "asc" ? "ascending" : "descending"
                        : undefined
                    }
                    className={cn(
                      cellPad,
                      "text-left font-medium text-muted-foreground",
                      column.hideOnMobile && "hidden sm:table-cell",
                      column.hideOnTablet && "hidden md:table-cell",
                      column.headerClassName
                    )}
                  >
                    {column.sortable && onSort ? (
                      <button
                        type="button"
                        onClick={() => handleSort(column.key)}
                        className="-mx-1 inline-flex select-none items-center gap-1 rounded px-1 font-medium hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {column.header}
                        {renderSortIcon(column.key)}
                      </button>
                    ) : (
                      <div className="inline-flex items-center gap-1">{column.header}</div>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody ref={filasRef}>
              {loading ? (
                <tr>
                  <td colSpan={columns.length + (selectable ? 1 : 0)} className="p-0">
                    <SkeletonTable rows={5} columns={columns.length + (selectable ? 1 : 0)} />
                  </td>
                </tr>
              ) : data.length === 0 ? (
                <tr>
                  <td colSpan={columns.length + (selectable ? 1 : 0)} className="p-0">
                    <EmptyState
                      icon={FileX}
                      title={emptyMessage}
                      description={emptyAction ? undefined : "Probá ajustar los filtros o creá un nuevo registro"}
                      action={emptyAction}
                    />
                  </td>
                </tr>
              ) : (
                data.map((item) => {
                  const key = keyExtractor(item)
                  const isSelected = selectedKeys.includes(key)
                  const isExpanded = expandedKeys?.has(key)
                  const expandedContent = isExpanded && renderExpandedRow ? renderExpandedRow(item) : null
                  const totalCols = columns.length + (selectable ? 1 : 0)
                  return (
                    <React.Fragment key={key}>
                      <tr
                        className={cn(
                          "border-b transition-colors",
                          !isExpanded && "last:border-0",
                          onRowClick && "cursor-pointer hover:bg-muted/50",
                          isSelected && "bg-primary/5",
                          rowClassName?.(item)
                        )}
                        onClick={(e) => {
                    if (naceDeControlInteractivo(e.target)) return
                    onRowClick?.(item)
                  }}
                      >
                        {selectable && (
                          <td className={cellPad} onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              aria-label={`Seleccionar ${rowLabel ? rowLabel(item) : "fila"}`}
                              checked={isSelected}
                              onChange={() => handleSelectRow(key)}
                              className="h-4 w-4 rounded border-input"
                            />
                          </td>
                        )}
                        {columns.map((column) => (
                          <td
                            key={column.key}
                            className={cn(
                              cellPad,
                              column.hideOnMobile && "hidden sm:table-cell",
                              column.hideOnTablet && "hidden md:table-cell",
                              column.className
                            )}
                          >
                            {column.render
                              ? column.render(item)
                              : (item as any)[column.key]}
                          </td>
                        ))}
                      </tr>
                      {expandedContent && (
                        <tr data-fila-extra="" className="border-b last:border-0">
                          <td colSpan={totalCols} className="px-4 py-3 bg-muted/30">
                            {expandedContent}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pagination */}
      {pagination && (
        <DataTablePagination {...pagination} dataLength={data.length} />
      )}
    </div>
  )
}

// Pagination component
interface DataTablePaginationProps {
  page: number
  pageSize: number
  total: number
  dataLength: number
  onPageChange: (page: number) => void
  onPageSizeChange?: (size: number) => void
  pageSizeOptions?: number[]
}

function DataTablePagination({
  page,
  pageSize,
  total,
  dataLength,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 20, 50, 100],
}: DataTablePaginationProps) {
  const totalPages = Math.ceil(total / pageSize)
  const start = (page - 1) * pageSize + 1
  const end = Math.min(page * pageSize, total)

  return (
    // Phones: one row (count · arrows), and nothing at all for a single page
    <div className={cn("flex flex-row items-center justify-between gap-2 px-2 sm:gap-4", totalPages <= 1 && "max-sm:hidden")}>
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <span className="hidden sm:inline">
          Mostrando {start} - {end} de {total}
        </span>
        <span className="sm:hidden">
          {start}-{end}/{total}
        </span>
        {onPageSizeChange && (
          <>
            <span className="hidden sm:inline">|</span>
            <div className="hidden sm:flex items-center gap-1">
              <span>Filas:</span>
              <Select
                value={pageSize.toString()}
                onValueChange={(value) => onPageSizeChange(Number(value))}
              >
                <SelectTrigger aria-label="Filas por página" className="h-8 w-auto min-w-[60px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {pageSizeOptions.map((size) => (
                    <SelectItem key={size} value={size.toString()}>
                      {size}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </>
        )}
      </div>

      <div className="flex items-center gap-1">
        <IconButton
          label="Primera página"
          variant="outline"
          className="h-9 w-9 sm:h-8 sm:w-8"
          onClick={() => onPageChange(1)}
          disabled={page === 1}
        >
          <ChevronsLeft className="h-4 w-4" />
        </IconButton>
        <IconButton
          label="Página anterior"
          variant="outline"
          className="h-9 w-9 sm:h-8 sm:w-8"
          onClick={() => onPageChange(page - 1)}
          disabled={page === 1}
        >
          <ChevronLeft className="h-4 w-4" />
        </IconButton>

        <div className="flex items-center gap-1 mx-2">
          <span className="text-sm whitespace-nowrap">
            {page}/{totalPages}
          </span>
        </div>

        <IconButton
          label="Página siguiente"
          variant="outline"
          className="h-9 w-9 sm:h-8 sm:w-8"
          onClick={() => onPageChange(page + 1)}
          disabled={page >= totalPages}
        >
          <ChevronRight className="h-4 w-4" />
        </IconButton>
        <IconButton
          label="Última página"
          variant="outline"
          className="h-9 w-9 sm:h-8 sm:w-8"
          onClick={() => onPageChange(totalPages)}
          disabled={page >= totalPages}
        >
          <ChevronsRight className="h-4 w-4" />
        </IconButton>
      </div>
    </div>
  )
}

// Filter bar component
interface FilterOption {
  value: string
  label: string
}

interface Filter {
  key: string
  label: string
  type: "select" | "date" | "dateRange"
  options?: FilterOption[]
  value: string
  onChange: (value: string) => void
}

interface DataTableFiltersProps {
  filters: Filter[]
  onClearAll?: () => void
}

export function DataTableFilters({ filters, onClearAll }: DataTableFiltersProps) {
  const hasActiveFilters = filters.some((f) => f.value !== "")

  return (
    <div className="flex flex-wrap items-center gap-2">
      {filters.map((filter) => (
        <div key={filter.key} className="flex items-center gap-1 w-full sm:w-auto">
          {filter.type === "select" && filter.options && (
            <Select
              value={filter.value || "all"}
              onValueChange={(value) => filter.onChange(value === "all" ? "" : value)}
            >
              <SelectTrigger aria-label={filter.label} className="h-9 w-full sm:w-auto sm:min-w-[140px]">
                <SelectValue placeholder={filter.label} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{filter.label}</SelectItem>
                {filter.options.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {filter.type === "date" && (
            <DatePicker
              value={filter.value}
              onChange={filter.onChange}
              placeholder={filter.label}
            />
          )}
        </div>
      ))}
      {hasActiveFilters && onClearAll && (
        <Button
          variant="ghost"
          size="sm"
          onClick={onClearAll}
          className="h-9 text-muted-foreground"
        >
          Limpiar filtros
        </Button>
      )}
    </div>
  )
}

export { DataTablePagination }
