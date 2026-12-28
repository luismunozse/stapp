"use client"

import { useState, useEffect, useCallback, useRef } from "react"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { FormActionBar } from "@/components/ui/form-action-bar"
import { DraftRestoredNotice, RecordChangedNotice } from "@/components/ui/draft-restored-notice"
import { X, ChevronDown, ChevronUp, Plus, Check, ImagePlus, Trash2, Package, AlertTriangle, PlusCircle, Pencil, MapPin } from "lucide-react"
import type { Inventario } from "@/types"
import { useTiposDispositivo } from "@/hooks/use-tipos-dispositivo"
import { compressImage } from "@/lib/image-compression"
import { parseMoneyInput, parseCantidad } from "@/lib/parse-money"
import { validateBarcode, computeEAN13CheckDigit } from "@/lib/barcode-validation"
import { ignoreSelectEcho } from "@/lib/radix-select-echo"
import useSWR from "swr"
import { useModal } from "@/contexts/modal-context"
import { useFormDraft, fingerprintRecord } from "@/hooks/use-form-draft"
import { archivosConStock, filasEnOrden, stockTotal, type VarianteLeida } from "@/lib/variantes-filas"
import type { CompartidosForm } from "@/lib/variantes-guardado"
import { aBorrador, esVariantesDeBorrador, restaurarVariantes, type VariantesDeBorrador } from "@/lib/variantes-borrador"
import { VariantesSection } from "@/components/inventario/variantes/variantes-section"
import { PromoverDialog } from "@/components/inventario/variantes/promover-dialog"
import { ElegirExistentesDialog } from "@/components/inventario/elegir-existentes-dialog"
import { AgruparDialog } from "@/components/inventario/agrupar-dialog"
import { useFotosVariantes } from "@/components/inventario/variantes/use-fotos-variantes"
import { useVariantesForm } from "@/components/inventario/variantes/use-variantes-form"
import { validezDeVariantes } from "@/components/inventario/variantes/vista"
import { SelectorMoneda } from "@/components/moneda/selector-moneda"
import { EquivalenteLocal } from "@/components/moneda/equivalente-local"
import { DialogoCambioMoneda } from "@/components/moneda/dialogo-cambio-moneda"
import { useMoneda } from "@/hooks/use-moneda"
import { convertirPrecioCatalogo, cotizacionDe, type MonedaCatalogo } from "@/lib/currency/catalogo"
import { unidadRedondeo } from "@/lib/currency/convert"
import { useCurrency } from "@/contexts/currency-context"
import { ejemplosTextos } from "@/lib/rubros/ejemplos-textos"
import { SelectorIvaProducto } from "@/components/inventario/selector-iva-producto"
import { AroCarga } from "@/components/ui/spinner"
import { leerApi } from "@/lib/pedir-api"

interface ProveedorLite {
  id: string
  nombre: string
  activo?: boolean
}

interface DuplicateMatch {
  id: string
  codigo: string
  nombre: string
  categoria: string
  tipoDispositivo: string
  stock: number
  precioCompra: number
  precioVenta: number
  proveedor: string | null
  score: number
}

const proveedoresFetcher = async (url: string): Promise<ProveedorLite[]> => {
  const data = await leerApi(url)
  return Array.isArray(data) ? data : []
}

interface DepositoLite {
  id: string
  nombre: string
  principal?: boolean
  activo?: boolean
  /** The deposito the server proposes for new stock (the user's sucursal, or the org's principal). */
  sugerido?: boolean
}

const depositosFetcher = async (url: string): Promise<DepositoLite[]> => {
  const json = await leerApi(url)
  return Array.isArray(json?.data) ? json.data : []
}

const inventarioSchema = z.object({
  nombre: z.string().min(1, "Escribí el nombre"),
  categoria: z.string().min(1, "Elegí la categoría"),
  tipoDispositivo: z.string().min(1, "Elegí el tipo"),
  stock: z.number().int().min(0),
  precioCompra: z.number().min(0),
  precioVenta: z.number().min(0),
  proveedorId: z.string().min(1).nullable().optional(),
  stockMinimo: z.number().int().min(0).nullable().optional(),
  stockMaximo: z.number().int().min(0).nullable().optional(),
  puntoReorden: z.number().int().min(0).nullable().optional(),
  ubicacion: z.string().max(200, "Máximo 200 caracteres").nullable().optional(),
  // Solo alta. null = "el principal": el default se DERIVA al renderizar en vez
  // de setearse cuando llegan los depósitos (ver `depositoEfectivo`).
  depositoId: z.string().min(1).nullable().optional(),
  // Validación de checksum NO bloquea: el form muestra sugerencia inline
  // (ver bloque debajo del input). Códigos internos / impresos sin checksum
  // estricto deben poder guardarse igual; bloquearlos fue causa de "no se
  // registran EAN-13" en codes genéricos no-GS1.
  barcode: z.string().nullable().optional(),
  diasGarantiaDefault: z.number().int().min(0).nullable().optional(),
  trackeaLotes: z.boolean().optional(),
  trackeaSeries: z.boolean().optional(),
  esKit: z.boolean().optional(),
  tipoKit: z.enum(["ENSAMBLADO", "VIRTUAL"]).nullable().optional(),
  // Currency of the price (null = local). In a variant group it is the group's.
  moneda: z.enum(["USD", "EUR"]).nullable().optional(),
  // Tasa de IVA propia del producto (%): null = la del negocio.
  ivaTasa: z.number().nullable().optional(),
})

type InventarioFormData = z.infer<typeof inventarioSchema>

/**
 * Valores base del formulario: prefill de edicion, o blanco (con el barcode del
 * scanner, si vino uno) para el alta.
 *
 * Vive afuera del componente y en UNA sola funcion a proposito. Es la base del
 * `useForm`, del reset de edicion, del descarte de borrador y del token de
 * frescura que compara este formulario contra el registro (`fingerprintRecord`,
 * mas abajo): mientras las cuatro cosas salgan de aca, agregar un campo al
 * formulario lo agrega a las cuatro y no pueden separarse.
 */
/** Values a new product starts with when it comes from somewhere else (a catalog item). */
export interface InventarioPrefill {
  nombre: string
  precioVenta: number
  stock: number
}

function inventarioFormDefaults(
  item?: Inventario | null,
  initialBarcode?: string | null,
  prefill?: InventarioPrefill | null
): InventarioFormData {
  return item
    ? {
        nombre: item.nombre,
        categoria: item.categoria,
        tipoDispositivo: item.tipoDispositivo,
        stock: item.stock,
        // precioCompra viene en null cuando la fuente no expuso el costo. El
        // input necesita un número, así que arranca en 0 — pero ese 0 no se
        // envía: onSubmit omite el campo del payload cuando el item cargó
        // sin costo (ver `costoCargado`).
        precioCompra: item.precioCompra ?? 0,
        precioVenta: item.precioVenta,
        proveedorId: item.proveedorId ?? null,
        stockMinimo: item.stockMinimo ?? null,
        stockMaximo: item.stockMaximo ?? null,
        puntoReorden: item.puntoReorden ?? null,
        barcode: item.barcode ?? null,
        diasGarantiaDefault: (item as any).diasGarantiaDefault ?? null,
        ubicacion: item.ubicacion ?? null,
        trackeaLotes: item.trackeaLotes ?? false,
        trackeaSeries: item.trackeaSeries ?? false,
        esKit: item.esKit ?? false,
        tipoKit: item.tipoKit ?? null,
        moneda: item.moneda ?? null,
        ivaTasa: item.ivaTasa ?? null,
      }
    : {
        nombre: prefill?.nombre ?? "",
        categoria: "",
        tipoDispositivo: "",
        stock: prefill?.stock ?? 0,
        precioCompra: 0,
        precioVenta: prefill?.precioVenta ?? 0,
        proveedorId: null,
        stockMinimo: null,
        stockMaximo: null,
        puntoReorden: null,
        barcode: initialBarcode ?? null,
        diasGarantiaDefault: null,
        ubicacion: null,
        depositoId: null,
        trackeaLotes: false,
        trackeaSeries: false,
        esKit: false,
        tipoKit: null,
        moneda: null,
        ivaTasa: null,
      }
}

/**
 * Estado del formulario que NO vive en react-hook-form y que igual es trabajo
 * escrito: los inputs inline de "nuevo tipo" / "nueva categoria" (texto que el
 * operador ya tipeo y que todavia no existe en el servidor) y el panel de
 * umbrales de stock, que se abre a mano.
 *
 * Un snapshot de `getValues()` a secas los tira en silencio: el borrador
 * volveria "restaurado" con el panel cerrado y el tipo a medio crear perdido,
 * que es justo la parte que cuesta volver a cargar.
 */
interface InventarioDraftUi {
  showStockConfig: boolean
  showNewTipo: boolean
  newTipo: string
  showNewCategoria: boolean
  newCategoria: string
  /** Habia una imagen elegida sin subir. El `File` NO se persiste (ver el
   *  snapshot del hook, mas abajo): esto es solo la marca que le permite al
   *  aviso decir que hay que volver a elegirla. */
  imagenPendiente: boolean
  /** La seccion de variantes SIN costos (ver lib/variantes-borrador.ts). Solo con el interruptor prendido. */
  variantes?: VariantesDeBorrador
  /** Ids de las filas que tenian una foto elegida sin subir. Ids y nada mas: los archivos no se persisten. */
  fotosPendientes?: string[]
}

/**
 * Los campos del formulario TAL COMO SE PERSISTEN: sin el costo de compra.
 *
 * `precioCompra` es el unico campo de esta pantalla con permiso propio -- el
 * formulario lo oculta y lo saca del payload cuando la fuente no lo expuso (ver
 * `costoCargado`) -- y un borrador es exactamente lo contrario de eso: vive
 * hasta 7 dias en localStorage, en texto plano, sobrevive al logout a proposito
 * y esta en una terminal de mostrador que varias personas comparten. Lo que
 * `getValue()` devuelve queda legible para el operador siguiente, sea cual sea
 * su rol. Persistir el costo de un proveedor ahi es el mismo error que
 * lib/cliente-draft-projection.ts existe para no repetir con el dni y el cuit.
 *
 * Se excluye SIEMPRE, no solo cuando el rol actual no puede ver el costo: la
 * amenaza es quien use la maquina despues, no quien la esta usando ahora.
 * Volver a tipear un costo cuesta una linea; que salga de la organizacion no se
 * deshace.
 *
 * El tipo es lo que lo sostiene: `getValue()` devuelve esto, asi que un
 * `getValues()` crudo no compila y el campo solo puede volver si alguien lo
 * agrega a mano.
 *
 * Sin bump de DRAFT_SCHEMA_VERSION, a diferencia de los dos anteriores: esos
 * retiraban entradas que YA estaban escritas en las terminales bajo una regla
 * mas laxa, y aca no hay ninguna -- el borrador de este formulario no existe
 * todavia fuera de esta rama. Bumpear igual borraria los borradores vivos de
 * orden, recepcion y cliente, que es exactamente el trabajo que el hook existe
 * para proteger. Lo que pueda haber quedado en una maquina de desarrollo lo
 * cubre `sinCostoDeCompra` al leer.
 */
type InventarioDraftValues = Omit<InventarioFormData, "precioCompra">

/** Runtime de la exclusion de arriba. Tambien se aplica al LEER: un borrador
 *  escrito antes de esta regla todavia puede traer el costo en disco, y
 *  restaurarlo seria devolverlo a la pantalla igual. */
function sinCostoDeCompra(
  values: InventarioFormData | InventarioDraftValues
): InventarioDraftValues {
  const { precioCompra: _costo, ...rest } = values as InventarioFormData
  return rest
}

/**
 * Lo unico de este formulario que llega a localStorage.
 *
 * Los campos de react-hook-form van SEPARADOS del estado de UI y no mezclados
 * en un objeto plano: el submit spreadea los valores del formulario dentro del
 * payload (`{ ...rest }` en onSubmit), asi que una clave de UI que se cuele en
 * ese nivel viaja al POST/PUT. Con el corte hecho por tipo, `reset()` recibe
 * `values` y nada mas, y agregar una clave de UI manana no puede terminar en la
 * API por olvido.
 */
interface InventarioDraftValue {
  values: InventarioDraftValues
  ui: InventarioDraftUi
}

// Categorías específicas por tipo de dispositivo
const categoriasPorTipo: Record<string, string[]> = {
  CELULAR: ["Pantallas", "Protectores", "Baterías", "Fundas", "Cargadores", "Flex", "Módulos", "Otros"],
  COMPUTADORA: ["Pantallas", "Teclados", "Baterías", "Memorias", "Discos", "Cargadores", "Otros"],
  TABLET: ["Pantallas", "Protectores", "Baterías", "Fundas", "Cargadores", "Flex", "Otros"],
  CONSOLA: ["Joysticks", "Fuentes", "Flex", "Lectoras", "Coolers", "Otros"],
  SMARTWATCH: ["Mallas", "Pantallas", "Baterías", "Cargadores", "Otros"],
  IMPRESORA: ["Cartuchos", "Tóners", "Cabezales", "Rodillos", "Fuentes", "Placas", "Otros"],
  NOTEBOOK: ["Pantallas", "Teclados", "Baterías", "Memorias", "Discos", "Cargadores", "Bisagras", "Otros"],
  LAPTOP: ["Pantallas", "Teclados", "Baterías", "Memorias", "Discos", "Cargadores", "Bisagras", "Otros"],
  TELEVISION: ["Pantallas", "Fuentes", "Placas", "LED", "Cables", "Controles", "Otros"],
  TV: ["Pantallas", "Fuentes", "Placas", "LED", "Cables", "Controles", "Otros"],
  HELADERA: ["Compresores", "Termostatos", "Motores", "Válvulas", "Resistencias", "Otros"],
  MICROONDAS: ["Magnetrones", "Fusibles", "Motores", "Placas", "Otros"],
  LAVARROPAS: ["Motores", "Bombas", "Correas", "Electrválvulas", "Placas", "Otros"],
  AIRE_ACONDICIONADO: ["Compresores", "Filtros", "Motores", "Placas", "Gas refrigerante", "Otros"],
  ACCESORIOS: ["Auriculares", "Parlantes", "Cables", "Adaptadores", "Cargadores", "Soportes", "Otros"],
  TODOS: ["Pantallas", "Baterías", "Fundas", "Teclados", "Memorias", "Cargadores", "Otros"],
}

/** The fields every variant of a group shares, as the form holds them. */
function compartidosDe(values: InventarioFormData | InventarioDraftValues): CompartidosForm {
  return {
    categoria: values.categoria,
    tipoDispositivo: values.tipoDispositivo,
    proveedorId: values.proveedorId ?? null,
    diasGarantiaDefault: values.diasGarantiaDefault ?? null,
    trackeaLotes: !!values.trackeaLotes,
    trackeaSeries: !!values.trackeaSeries,
  }
}

/** The standalone product that becomes one of the variants, as the reducer wants it. */
function itemPromovido(item: Inventario): VarianteLeida {
  return {
    id: item.id,
    atributos: null,
    codigo: item.codigo,
    barcode: item.barcode ?? null,
    precioVenta: item.precioVenta,
    precioCompra: item.precioCompra ?? undefined,
    stock: item.stock,
    stockReservado: item.stockReservado ?? 0,
    stockMinimo: item.stockMinimo ?? null,
    stockMaximo: item.stockMaximo ?? null,
    puntoReorden: item.puntoReorden ?? null,
    ubicacion: item.ubicacion ?? null,
    imagenUrl: item.imagenUrl ?? null,
  }
}

const textoDeFotos = (n: number) => (n === 1 ? "No se pudo subir 1 foto." : `No se pudieron subir ${n} fotos.`)

export interface ItemGuardado {
  id: string
  codigo: string
  nombre: string
  precioCompra?: number | null
}

interface InventarioFormProps {
  item?: Inventario | null
  // Barcode pre-cargado (p.ej. desde scanner cuando se crea un item nuevo)
  initialBarcode?: string | null
  onClose: () => void
  /**
   * Se dispara al guardar. Recibe el item resultante cuando se lo puede
   * identificar, para que el llamador lo vincule sin volver a buscarlo (lo usa
   * el picker del alta de orden de compra). Los llamadores que solo refrescan
   * una lista pueden ignorar el argumento.
   */
  onSuccess: (saved?: ItemGuardado) => void
  // Disparado al pedir editar un duplicado detectado. El padre debe cargar
  // ese item y reabrir el form en modo edición.
  onEditExisting?: (id: string) => void
  /**
   * Muestra la sección "Variantes". Apagado por defecto: sólo la lista de inventario lo
   * prende, y recién cuando la función se abre a los clientes.
   */
  permiteVariantes?: boolean
  /**
   * Alta que arranca con datos de otro lado (pasar un producto del catálogo a
   * inventario). Sin borrador: no restaura el del "producto nuevo" de siempre
   * encima de estos datos ni lo pisa con ellos.
   */
  prefill?: InventarioPrefill | null
}

export function InventarioForm({
  item,
  initialBarcode,
  onClose,
  onSuccess,
  onEditExisting,
  permiteVariantes = false,
  prefill = null,
}: InventarioFormProps) {
  const { showError, showWarning, confirm } = useModal()
  const { tipos: tiposDispositivo, loading: tiposLoading, error: tiposError, refetch: refetchTipos } = useTiposDispositivo({ incluirTodos: true })
  const [loading, setLoading] = useState(false)
  const [generatedCode, setGeneratedCode] = useState<string>("")
  const [showStockConfig, setShowStockConfig] = useState(
    !!(item?.stockMinimo || item?.stockMaximo || item?.puntoReorden)
  )
  const [showNewCategoria, setShowNewCategoria] = useState(false)
  const [newCategoria, setNewCategoria] = useState("")
  const [savingCategoria, setSavingCategoria] = useState(false)
  const [showNewTipo, setShowNewTipo] = useState(false)
  const [newTipo, setNewTipo] = useState("")
  const [savingTipo, setSavingTipo] = useState(false)

  // Imagen: el estado vive fuera de react-hook-form porque es multipart upload.
  // `imagenPreview` muestra preview inmediato; `pendingFile` es lo que se sube al submit.
  const [imagenPreview, setImagenPreview] = useState<string | null>(item?.imagenUrl || null)
  const [pendingFile, setPendingFile] = useState<File | null>(null)
  const [removeExistingImage, setRemoveExistingImage] = useState(false)
  const [uploadingImage, setUploadingImage] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Proveedores
  const { data: proveedores = [], error: errorProveedores } = useSWR<ProveedorLite[]>("/api/proveedores", proveedoresFetcher, {
    revalidateOnFocus: false,
  })

  // Detección de duplicados (solo alta nueva): nombre normalizado + mismo tipo + misma categoría.
  // Señal suave; el usuario decide si consolidar, editar el existente o crear igual.
  const [duplicates, setDuplicates] = useState<DuplicateMatch[]>([])
  const [consolidating, setConsolidating] = useState<string | null>(null)

  const {
    register,
    handleSubmit,
    formState: { errors, isDirty },
    reset,
    watch,
    getValues,
    setValue,
  } = useForm<InventarioFormData>({
    resolver: zodResolver(inventarioSchema),
    defaultValues: inventarioFormDefaults(item, initialBarcode, prefill),
  })

  const categoria = watch("categoria")
  const tipoDispositivo = watch("tipoDispositivo")

  // ¿La fuente expuso el costo de este item? Un item nuevo no tiene costo
  // previo que proteger, así que su 0 es un valor real. Un item cargado con
  // `precioCompra: null` llega sin costo porque el rol no puede verlo.
  //
  // Manda sobre el input y sobre el payload a la vez: si no se muestra, no se
  // manda (ver onSubmit). Antes vivía sólo en onSubmit, y el input se pintaba
  // igual sembrado en 0 — un costo inventado a la vista del operador.
  const costoCargado = !item || (item.precioCompra !== null && item.precioCompra !== undefined)

  // --- Variantes -------------------------------------------------------------
  //
  // El estado vive en el formulario (no en la sección: se desmonta al plegarla) y los
  // archivos de las fotos viven en su hook, fuera del estado y del borrador. Con
  // `permiteVariantes` apagado nada de esto se ve ni se llama.
  const precioVentaActual = Number(watch("precioVenta"))
  const precioCompraActual = Number(watch("precioCompra"))
  const esKitActual = !!watch("esKit")
  const fotos = useFotosVariantes()
  const guardadoEnSesion = useRef(false)
  /** Archived members the section does not list (no combination): they still take the group's currency. */
  const archivadasSinCombinacion = useRef(0)
  const variantes = useVariantesForm({
    permite: permiteVariantes,
    item,
    costoCargado,
    codigoBase: item?.codigo ?? generatedCode,
    precioBase: precioVentaActual,
    costoBase: costoCargado ? precioCompraActual : 0,
    esKit: esKitActual,
    // Opening a variant: the product's name is the group's base name, not the variant's.
    alHidratar: (lectura) => {
      setValue("nombre", lectura.grupo.nombre)
      archivadasSinCombinacion.current = lectura.archivadas.filter((a) => !a.atributos || a.atributos.length === 0).length
      compartidosGuardados.current =
        item && !guardadoEnSesion.current ? compartidosDe(inventarioFormDefaults(item)) : compartidosDe(getValues())
    },
  })
  const variantesActivo = permiteVariantes && variantes.estado.activo
  const validezVariantes = variantesActivo ? validezDeVariantes(variantes.estado) : null
  const [promoviendo, setPromoviendo] = useState(false)
  /** "Sumar productos existentes": eligiendo los productos, o ya con ellos en el dialogo de agrupar. */
  const [sumando, setSumando] = useState<"elegir" | Inventario[] | null>(null)
  const [guardarTrasPromover, setGuardarTrasPromover] = useState(false)
  /** Lo que valían los campos compartidos al leer el grupo (o al guardarlo): lo que no cambió no se manda. */
  const compartidosGuardados = useRef<CompartidosForm | null>(null)
  const filasNuevasConStock = variantesActivo
    ? filasEnOrden(variantes.estado).some((f) => !f.archivar && !f.existente && f.stockInicial > 0)
    : false

  // --- Moneda del precio -----------------------------------------------------
  //
  // With the variants section on, the currency is the group's: switching it converts (or keeps) every
  // variant's price and the group PUT carries it. Without the section a variant cannot change it (the
  // API refuses it too: the database would copy it to the siblings without converting their prices).
  const { config: configMoneda, tipoCambio } = useMoneda()
  // Tasa de IVA por producto: el select solo aparece si el negocio la usa (ver /api/configuracion/operativa).
  const { ivaPorProductoVisible, rubro } = useCurrency()
  const moneda: MonedaCatalogo = watch("moneda") ?? null
  /** The currency the server has: the item's, or the one a save in this session applied. */
  const monedaGuardada = useRef<MonedaCatalogo>(item?.moneda ?? null)
  // Another item loaded into this form (opening a duplicate) starts from its own currency.
  useEffect(() => {
    monedaGuardada.current = item?.moneda ?? null
  }, [item])
  const monedaDeVariante = !!item?.grupoId && !variantesActivo
  // An existing item (or group) whose cost this user cannot see: its stored cost would be relabeled
  // without converting, so the currency cannot change here.
  const monedaSinCosto = !!item && !costoCargado
  const monedaBloqueada = monedaDeVariante || monedaSinCosto
  // Archived members take the group's currency without their prices being converted.
  const hayArchivadas =
    variantesActivo &&
    (Object.keys(variantes.estado.archivadas).length > 0 ||
      archivadasSinCombinacion.current > 0 ||
      // A restored member whose price the client never saw is the same case.
      Object.values(variantes.estado.filas).some((f) => f.archivar || (f.restaurada && !f.precioTocado)))
  /** The currency picked while the prices have amounts: it waits for convert / keep / cancel. */
  const [monedaPedida, setMonedaPedida] = useState<{ a: MonedaCatalogo } | null>(null)
  const cotizacionCambio =
    monedaPedida && configMoneda ? cotizacionDe(moneda ?? monedaPedida.a, configMoneda, tipoCambio ?? null) : null

  const hayPrecios = () => {
    const v = getValues()
    if (Number(v.precioVenta) > 0 || (costoCargado && Number(v.precioCompra) > 0)) return true
    return (
      variantesActivo &&
      filasEnOrden(variantes.estado).some((f) => !f.archivar && (f.precioVenta > 0 || (f.precioCompra ?? 0) > 0))
    )
  }
  const fijarMoneda = (m: MonedaCatalogo) => setValue("moneda", m, { shouldDirty: true })
  const pedirMoneda = (m: MonedaCatalogo) => {
    if (m === moneda) return
    if (hayPrecios()) setMonedaPedida({ a: m })
    else fijarMoneda(m)
  }
  const convertirMoneda = () => {
    if (!monedaPedida || !configMoneda || cotizacionCambio === null) return
    const unidad = unidadRedondeo(configMoneda.redondeoConversion, configMoneda.monedaLocal)
    const de = moneda
    if (hayArchivadas) return
    const convertir = (monto: number) =>
      Number.isFinite(monto) ? convertirPrecioCatalogo(monto, de, monedaPedida.a, cotizacionCambio, unidad) : monto
    // The section first: its base then already matches the converted fields and nothing re-applies it.
    if (variantesActivo) variantes.dispatch({ tipo: "convertirPrecios", convertir })
    const v = getValues()
    setValue("precioVenta", convertir(Number(v.precioVenta)), { shouldDirty: true })
    if (costoCargado) setValue("precioCompra", convertir(Number(v.precioCompra)), { shouldDirty: true })
    fijarMoneda(monedaPedida.a)
    setMonedaPedida(null)
  }
  const mantenerMoneda = () => {
    if (monedaPedida) fijarMoneda(monedaPedida.a)
    setMonedaPedida(null)
  }

  // Depósito del stock inicial (solo alta, o filas nuevas de un grupo). Se muestra con 2+
  // depósitos activos; con uno solo no hay nada que elegir y el servidor usa el principal.
  const { data: depositos = [], error: errorDepositos } = useSWR<DepositoLite[]>(
    // With the feature off nothing changes: only a new product needs them.
    (permiteVariantes ? item && !item.grupoId && !variantesActivo : !!item) ? null : "/api/depositos",
    depositosFetcher,
    { revalidateOnFocus: false }
  )
  const depositosActivos = depositos.filter((d) => d.activo !== false)
  const mostrarDeposito = variantesActivo ? depositosActivos.length >= 2 && filasNuevasConStock : !item && depositosActivos.length >= 2
  const depositoElegido = watch("depositoId")
  const stockActual = Number(watch("stock"))
  const hayStockInicial = variantesActivo ? filasNuevasConStock : Number.isFinite(stockActual) && stockActual > 0
  // El valor mostrado se deriva: lo elegido si todavía existe y está activo
  // (un borrador viejo puede apuntar a uno que ya no), si no el que sugiere el
  // servidor (el de la sucursal de quien opera o el principal de la org). Así
  // no hay un setValue asíncrono sobre un Select ya montado.
  const depositoEfectivo =
    depositosActivos.find((d) => d.id === depositoElegido)?.id ??
    (depositosActivos.find((d) => d.sugerido) ?? depositosActivos.find((d) => d.principal) ?? depositosActivos[0])?.id ??
    null
  /** Lo que viaja al servidor: nada si no se muestra el Select o no hay stock. */
  const depositoAEnviar = (stock: number) =>
    mostrarDeposito && depositoEfectivo && stock > 0 ? { depositoId: depositoEfectivo } : {}

  // --- Borrador local (useFormDraft) ----------------------------------------
  //
  // Este formulario tiene ~20 campos que se cargan a mano y hasta ahora se
  // perdian enteros: un vencimiento de sesion, un click en el menu o el cierre
  // de la pestana los borraba sin dejar rastro.
  //
  // Tres particularidades frente a los otros tres call sites del hook:
  //
  //  1. La IMAGEN no se persiste. Vive fuera de react-hook-form porque es un
  //     upload multipart (ver el bloque de estado mas arriba) y es un `File`:
  //     `JSON.stringify` lo convierte en `{}`, y guardar su base64 en su lugar
  //     seria meter hasta varios MB en una cuota de ~5MB que ademas comparte
  //     con todos los otros borradores -- el `setItem` empieza a tirar
  //     QuotaExceededError y la persistencia deja de funcionar EN TODO EL
  //     PANEL, en silencio. Se guarda solo la marca `imagenPendiente` y el
  //     aviso le dice al operador que la vuelva a elegir.
  //
  //  2. El resto del estado de afuera de RHF SI se persiste (`InventarioDraftUi`).
  //
  //  3. `enabled` no hace falta: inventario-list monta este Card dentro de
  //     `{showForm && ...}`, o sea que desmonta de verdad al cerrar -- a
  //     diferencia de los dialogs, que quedan montados con `open=false`.
  const recordId = item?.id ?? null
  /** Huella de los campos que ESTE formulario edita, sobre la misma funcion que
   *  arma el prefill. `Inventario` no expone `updatedAt`, pero aunque lo
   *  expusiera no serviria: la fila se escribe en cada venta, cada recepcion y
   *  cada ajuste de stock, o sea que el token se moveria por trabajo de
   *  mostrador rutinario y borraria el borrador de quien tuviera la ficha
   *  abierta (ver la advertencia de `recordVersion` en el hook). */
  const itemRecordVersion = item ? fingerprintRecord(inventarioFormDefaults(item)) : null
  /** El borrador que este formulario efectivamente aplico. De aca se DERIVA el
   *  aviso (`draftNoticeVisible`) en vez de tener un booleano aparte que haya
   *  que apagar en cada camino de baja: `clearDraft` deja `draft` en null en
   *  todos ellos. Mismo criterio que los otros tres call sites. */
  const [appliedDraft, setAppliedDraft] = useState<InventarioDraftValue | null>(null)
  /** Latch POR IDENTIDAD del objeto, no por scope: el scope cambia en el render
   *  y `draft` recien en el commit siguiente, asi que una marca por `recordId`
   *  se adelanta al hook y aplica el borrador del registro anterior. */
  const draftAppliedRef = useRef<InventarioDraftValue | null>(null)
  /** Raiz del formulario para el gate de interaccion del hook. */
  const formRef = useRef<HTMLFormElement>(null)
  const {
    draft,
    ready: draftReady,
    clearDraft,
    notifyChange,
    hasUnsavedWork,
    recordChangedWhileEditing,
  } = useFormDraft<InventarioDraftValue>({
    feature: "inventario-form",
    enabled: !prefill,
    // En alta no hay id (el registro todavia no existe) y `generatedCode`
    // tampoco sirve de key: lo devuelve el servidor y cambia con la categoria y
    // el tipo, o sea que se movería mientras el operador carga. Queda UNA
    // entrada de "producto nuevo" por usuario, igual que el alta de ordenes.
    recordId,
    getValue: () => ({
      // `getValues()` y no `watch()`: leer el form entero en render suscribe el
      // componente a cada tecla y el borrador no necesita re-renderizar nada.
      // LIMITE DE PERSISTENCIA: sin el costo de compra (ver InventarioDraftValues).
      values: sinCostoDeCompra(getValues()),
      ui: {
        showStockConfig,
        showNewTipo,
        newTipo,
        showNewCategoria,
        newCategoria,
        // LIMITE DE PERSISTENCIA: la marca, nunca el archivo (ver punto 1).
        imagenPendiente: pendingFile !== null,
        // LIMITE DE PERSISTENCIA: sin costos y sin archivos (ver lib/variantes-borrador.ts).
        ...(variantesActivo ? { variantes: aBorrador(variantes.estado), fotosPendientes: fotos.idsConFotoPendiente() } : {}),
      },
    }),
    rootRef: formRef,
    // `reset()` no tira excepcion con un borrador de otra forma: aplica lo que
    // le den. Un borrador de hasta 7 dias escrito por una version anterior de
    // este formulario abriria la pantalla con basura, en silencio, y esos
    // valores saldrian tal cual en el POST/PUT.
    validate: (data) => {
      const value = data as InventarioDraftValue
      return (
        !!value &&
        typeof value === "object" &&
        !!value.values &&
        typeof value.values === "object" &&
        typeof value.values.nombre === "string" &&
        typeof value.values.categoria === "string" &&
        typeof value.values.tipoDispositivo === "string" &&
        !!value.ui &&
        typeof value.ui === "object"
      )
    },
    // En edicion el PUT manda el item entero, asi que restaurar un borrador
    // viejo encima de un registro que otro operador ya guardo lo pisaria.
    recordVersion: itemRecordVersion,
  })

  /** El aviso no puede sobrevivir al borrador que anuncia. */
  const draftNoticeVisible = draft !== null && appliedDraft === draft

  /**
   * Lo que el borrador NO pudo traer de vuelta. "Se restauro un borrador" a
   * secas seria una promesa que este formulario no cumple, y las dos cosas que
   * faltan son campos que el operador no va a mirar dos veces.
   *
   * El costo se nombra siempre que el campo este a la vista: no se persiste
   * NUNCA (ver InventarioDraftValues), asi que no hay forma de saber si el
   * borrador tenia uno -- y el input vuelve mostrando 0, que se lee como un
   * costo real. Cuando el rol no puede ver el costo el campo ni existe en la
   * pantalla, y ahi mencionarlo es mandar a alguien a un campo que no tiene.
   */
  const fotosDeVariantes = Array.isArray(appliedDraft?.ui?.fotosPendientes) ? appliedDraft.ui.fotosPendientes.length : 0
  const detalleDelAviso = [
    costoCargado ? "El costo no se guarda en el borrador: volvé a cargarlo." : null,
    // La foto queda afuera por ser un `File`. Se dice solo cuando habia una:
    // decirlo siempre es ruido sobre los altas que ni la usan.
    appliedDraft?.ui?.imagenPendiente
      ? "La foto no se guarda en el borrador: volvé a seleccionarla."
      : null,
    fotosDeVariantes === 1
      ? "La foto de 1 variante no se guarda en el borrador: volvé a elegirla."
      : fotosDeVariantes > 1
        ? `Las fotos de ${fotosDeVariantes} variantes no se guardan en el borrador: volvé a elegirlas.`
        : null,
  ]
    .filter(Boolean)
    .join(" ")

  // Categorías disponibles según el tipo seleccionado
  // Prioritize dynamic categories from device type config, fallback to hardcoded map
  const categoriasDisponibles = (() => {
    if (!tipoDispositivo) return []
    const tipoConfig = tiposDispositivo.find(t => t.codigo === tipoDispositivo)
    const dynamicCats = tipoConfig?.config?.categoriasInventario
    if (dynamicCats && dynamicCats.length > 0) return dynamicCats
    return categoriasPorTipo[tipoDispositivo] || categoriasPorTipo.TODOS
  })()

  // Limpiar categoría cuando cambia el tipo
  useEffect(() => {
    if (tipoDispositivo && categoria && !categoriasDisponibles.includes(categoria)) {
      setValue("categoria", "")
    }
  }, [tipoDispositivo, categoria, categoriasDisponibles, setValue])

  // Generar código automáticamente para items nuevos.
  // Usado también en el reintento de submit cuando hay colisión de código.
  const fetchCode = useCallback(async (cat: string, tipo: string, signal?: AbortSignal) => {
    if (!cat || !tipo || item) return
    try {
      const params = new URLSearchParams({ categoria: cat, tipoDispositivo: tipo })
      const res = await fetch(`/api/inventario/next-code?${params}`, { signal })
      if (res.ok) {
        const data = await res.json()
        if (data.codigo) {
          setGeneratedCode(data.codigo)
        }
      }
    } catch (error) {
      if ((error as Error)?.name === "AbortError") return
      console.error("Error fetching code:", error)
    }
  }, [item])

  // Debounce + abort: cambios rápidos de tipo/categoría no disparan N requests.
  useEffect(() => {
    if (item || !categoria || !tipoDispositivo) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      fetchCode(categoria, tipoDispositivo, controller.signal)
    }, 200)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [categoria, tipoDispositivo, item, fetchCode])

  useEffect(() => {
    if (item) {
      reset(inventarioFormDefaults(item))
      setImagenPreview(item.imagenUrl || null)
      setPendingFile(null)
      setRemoveExistingImage(false)
    }
  }, [item, reset])

  // Los cambios de react-hook-form no re-renderizan el componente para los
  // campos que nadie observa (stock, precios, ubicacion, umbrales...), asi que
  // hay que avisarle al borrador por suscripcion o dejarian de programar
  // grabados.
  useEffect(() => {
    const subscription = watch(() => notifyChange())
    return () => subscription.unsubscribe()
  }, [watch, notifyChange])

  // Pre-fill barcode from scanner.
  // - Item nuevo: setea siempre.
  // - Item existente: setea solo si barcode está vacío (caso scanner matcheó
  //   por codigo y queremos persistir el EAN para próximos escaneos).
  useEffect(() => {
    if (!initialBarcode) return
    if (!item) {
      setValue("barcode", initialBarcode, { shouldDirty: true, shouldTouch: true })
    } else if (!item.barcode) {
      setValue("barcode", initialBarcode, { shouldDirty: true, shouldTouch: true })
    }
  }, [item, initialBarcode, setValue])

  // Aplicacion del borrador. Declarado DESPUES del prefill de edicion y del
  // pre-cargado del scanner, que es lo que le da al borrador la ultima palabra
  // sobre esos mismos campos.
  useEffect(() => {
    // El latch se toca DESPUES de saber que hay algo que aplicar: marcarlo antes
    // deja el formulario "con el borrador ya aplicado" sin haberlo aplicado, y
    // un borrador que aparezca despues (otra pestana escribiendo la misma key)
    // se cuenta como restaurado, se pisa en silencio y el aviso no sale nunca.
    if (!draftReady || !draft || draftAppliedRef.current === draft) return
    draftAppliedRef.current = draft
    try {
      // Encima del prefill, no en su lugar: la proyeccion deja el costo afuera
      // a proposito (ver InventarioDraftValues), asi que aplicar el borrador tal
      // cual lo pondria en blanco -- y el PUT manda el item entero.
      reset({
        ...inventarioFormDefaults(item, initialBarcode, prefill),
        ...sinCostoDeCompra(draft.values),
        // ...salvo el codigo que el lector acaba de entregar, que va DESPUES del
        // borrador. Es el unico campo de esta pantalla que el operador no tipeo
        // y no vuelve a mirar: un borrador de hasta 7 dias lo reemplazaba --
        // casi siempre por null -- y el producto se guardaba sin el codigo que
        // se acababa de escanear. La condicion es la misma del prefill del
        // scanner: nunca pisa un barcode que el item ya tenia guardado.
        ...(initialBarcode && !item?.barcode ? { barcode: initialBarcode } : {}),
      })
      setShowStockConfig(draft.ui?.showStockConfig === true)
      setShowNewTipo(draft.ui?.showNewTipo === true)
      setNewTipo(typeof draft.ui?.newTipo === "string" ? draft.ui.newTipo : "")
      setShowNewCategoria(draft.ui?.showNewCategoria === true)
      setNewCategoria(typeof draft.ui?.newCategoria === "string" ? draft.ui.newCategoria : "")
      setAppliedDraft(draft)
    } catch (error) {
      // Un borrador de otra forma no puede tumbar la pantalla: la excepcion
      // correria dentro de un efecto y se llevaria el arbol entero.
      console.error("Borrador de inventario invalido, se descarta:", error)
      clearDraft()
      setAppliedDraft(null)
      reset(inventarioFormDefaults(item, initialBarcode, prefill))
    }
    // `item`/`initialBarcode` se leen adentro (base del prefill) pero no van en
    // las dependencias: el efecto corre por borrador nuevo y ahi lee el render
    // en curso, que es el que corresponde.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftReady, draft, reset, clearDraft])

  // Las variantes del borrador se aplican DESPUES del borrador y, en un grupo guardado, despues de leer el
  // grupo: antes, la lectura las pisaria. Se restauran sobre lo que el servidor tiene hoy (costo, stock y
  // foto guardados quedan como estan). Un borrador de otra forma se ignora; los archivos no vuelven nunca.
  const variantesRestauradas = useRef<InventarioDraftValue | null>(null)
  useEffect(() => {
    if (!permiteVariantes || !appliedDraft || variantesRestauradas.current === appliedDraft) return
    const guardado = !!item?.grupoId
    if (guardado && (variantes.cargando || !variantes.agrupado)) return
    variantesRestauradas.current = appliedDraft
    const delBorrador = appliedDraft.ui?.variantes
    if (!esVariantesDeBorrador(delBorrador)) return
    const restaurado = restaurarVariantes(delBorrador, variantes.estado, { guardado })
    if (restaurado) variantes.dispatch({ tipo: "reemplazar", estado: restaurado })
  }, [permiteVariantes, appliedDraft, item?.grupoId, variantes])

  // La seccion vive fuera de react-hook-form: sus cambios y los de las fotos elegidas tambien programan el borrador.
  const marcaDeFotos = fotos.idsConFotoPendiente().join(",")
  useEffect(() => {
    if (variantesActivo) notifyChange()
  }, [variantesActivo, variantes.estado, marcaDeFotos, notifyChange])

  /** Vuelve el formulario ENTERO al estado base -- incluido lo que vive fuera de
   *  react-hook-form. Resetear solo RHF dejaba el input de "nuevo tipo" abierto
   *  con el texto del borrador que se acababa de descartar. */
  const discardDraft = () => {
    // El aviso se apaga solo: `clearDraft` deja `draft` en null en este mismo
    // commit y de ahi se deriva (ver draftNoticeVisible).
    clearDraft()
    reset(inventarioFormDefaults(item, initialBarcode, prefill))
    setShowStockConfig(!!(item?.stockMinimo || item?.stockMaximo || item?.puntoReorden))
    setShowNewTipo(false)
    setNewTipo("")
    setShowNewCategoria(false)
    setNewCategoria("")
    setPendingFile(null)
    setImagenPreview(item?.imagenUrl || null)
    setRemoveExistingImage(false)
    if (fileInputRef.current) fileInputRef.current.value = ""
  }

  // Duplicate detection — dispara on blur del nombre (cuando el usuario pasa
  // al siguiente input). Fuzzy match por tokens en el backend; tipo/categoría
  // son filtros opcionales que acotan si están presentes.
  const nombre = watch("nombre")
  const checkDuplicates = useCallback(async () => {
    // Editing a variant also looks for duplicates, but never against itself or its siblings.
    if (item && !(permiteVariantes && item.grupoId)) return
    const trimmed = (nombre || "").trim()
    if (trimmed.length < 2) {
      setDuplicates([])
      return
    }
    try {
      const params = new URLSearchParams({ nombre: trimmed })
      if (tipoDispositivo) params.set("tipo", tipoDispositivo)
      if (categoria) params.set("categoria", categoria)
      if (item) {
        params.set("excludeId", item.id)
        if (item.grupoId) params.set("excludeGrupoId", item.grupoId)
      }
      const res = await fetch(`/api/inventario/check-duplicate?${params}`)
      if (!res.ok) return
      const data = await res.json()
      setDuplicates(data.matches || [])
    } catch { /* network error */ }
  }, [nombre, tipoDispositivo, categoria, item, permiteVariantes])

  // Si el usuario sigue escribiendo tras ver el aviso, limpiamos el warning
  // para evitar mostrar matches desactualizados.
  useEffect(() => {
    setDuplicates([])
  }, [nombre])

  // Sumar stock del item nuevo al existente y cerrar el formulario.
  // Genera un movimiento ENTRADA con referenciaTipo=CONSOLIDACION para trazabilidad.
  const handleConsolidate = async (match: DuplicateMatch) => {
    const values = watch()
    const stockToAdd = Number(values.stock) || 0
    if (stockToAdd <= 0) {
      await showError("Ingresá una cantidad de stock mayor a 0 para sumar al existente.")
      return
    }
    // Consolidar cierra el formulario (onSuccess), así que del producto nuevo
    // sobrevive únicamente el stock: nombre, precios, ubicación e imagen
    // pendiente se descartan. Mismo criterio que el botón de al lado.
    const confirmado = await confirm({
      title: "Sumar el stock al producto existente",
      description:
        `Se van a sumar ${stockToAdd} al stock de "${match.nombre}" y este formulario se va a cerrar: se pierde el resto de lo que cargaste para el producto nuevo. No se puede deshacer.`,
      confirmText: "Sumar stock",
      cancelText: "Seguir con el nuevo",
      variant: "danger",
    })
    if (!confirmado) return
    setConsolidating(match.id)
    try {
      const res = await fetch(`/api/inventario/${match.id}/stock`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "delta",
          value: stockToAdd,
          tipo: "ENTRADA",
          referenciaTipo: "CONSOLIDACION",
          // Mismo depósito que habría recibido el alta.
          ...depositoAEnviar(stockToAdd),
          motivo: `Consolidación desde alta duplicada (${values.nombre})`,
        }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || "Error al sumar stock")
      }
      // El alta se consumio: el stock que se estaba cargando ya entro contra el
      // item existente. Dejar el borrador vivo reabriria "Nuevo Item" con ese
      // mismo producto y el operador lo cargaria dos veces.
      clearDraft()
      // El alta se resolvió contra el item existente, así que el llamador que
      // esperaba vincular algo se queda con ese, no con uno nuevo.
      onSuccess({
        id: match.id,
        codigo: match.codigo,
        nombre: match.nombre,
        precioCompra: null,
      })
    } catch (err) {
      console.error("Error consolidando stock:", err)
      await showError(err instanceof Error ? err.message : "Error al sumar stock")
    } finally {
      setConsolidating(null)
    }
  }

  // Abrir el duplicado existente reemplaza este formulario: el padre carga ese
  // item y lo pasa como `item`, lo que dispara el reset() de más arriba y pisa
  // todos los campos cargados para el producto nuevo. El aviso de duplicados
  // aparece justo después de escribir el nombre, o sea con trabajo en pantalla
  // por definición.
  //
  // Ya no es irreversible: al mover `item` de null a un objeto cambia la key del
  // borrador (`new` -> `edit:{id}`) y el hook vuelca lo pendiente ANTES de
  // cambiarla, asi que lo cargado para el producto nuevo queda en su propia
  // entrada y vuelve solo al reabrir "Nuevo Item". La confirmación se queda
  // igual —la pantalla cambia debajo de la mano y eso se avisa— pero dice lo que
  // realmente pasa: prometer una pérdida que no ocurre es tan malo como
  // ocultarla, porque enseña a desconfiar del resto de los avisos.
  const handleEditExisting = async (match: DuplicateMatch) => {
    if (!onEditExisting) return
    // `hasUnsavedWork()` y no solo `isDirty`: el borrador se aplica con
    // `reset()`, que deja `isDirty` en false. Una recarga con borrador en disco
    // devolvia el formulario LLENO de trabajo restaurado y con el aviso de
    // duplicados arriba, y "Editar este" cambiaba la pantalla entera sin
    // preguntar nada -- justo el caso para el que existe la confirmacion. El
    // hook ya sabe la respuesta (lo escrito por el operador, o un borrador
    // restaurado que sigue en pantalla); calcularla aparte es dejarla derivar.
    const hayTrabajoSinGuardar = isDirty || pendingFile !== null || hasUnsavedWork()
    if (hayTrabajoSinGuardar) {
      const confirmado = await confirm({
        title: "Abrir el producto existente",
        description:
          `Se va a cargar "${match.nombre}" en este formulario. Lo que cargaste para el producto nuevo queda guardado como borrador y vuelve al abrir "Nuevo ítem"` +
          (pendingFile ? ", salvo la foto, que hay que elegir de nuevo." : "."),
        confirmText: "Abrir el existente",
        cancelText: "Seguir con el nuevo",
      })
      if (!confirmado) return
    }
    onEditExisting(match.id)
  }

  // Agrupar productos existentes guarda el grupo y cierra este formulario: lo que se estaba cargando aca
  // no se guarda. Con trabajo sin guardar se avisa antes de abrir el selector (mismo criterio que arriba).
  const abrirSumarExistentes = async () => {
    // Sin hasUnsavedWork(): el click en el boton ya cuenta como interaccion para el hook. Un borrador
    // restaurado que sigue en pantalla si es trabajo (reset() deja isDirty en false).
    const hayTrabajoSinGuardar = isDirty || pendingFile !== null || draftNoticeVisible
    if (hayTrabajoSinGuardar) {
      const confirmado = await confirm({
        title: "Sumar productos existentes",
        description: "Lo que cargaste en este formulario no se guarda. ¿Seguís?",
        confirmText: "Seguir",
        cancelText: "Volver al formulario",
      })
      if (!confirmado) return
    }
    setSumando("elegir")
  }

  const handleAddTipo = async () => {
    const nombre = newTipo.trim()
    if (!nombre) return

    // Check if already exists
    const existing = tiposDispositivo.find(t => t.nombre.toLowerCase() === nombre.toLowerCase())
    if (existing) {
      setValue("tipoDispositivo", existing.codigo, { shouldValidate: true, shouldDirty: true })
      setShowNewTipo(false)
      setNewTipo("")
      return
    }

    setSavingTipo(true)
    try {
      // Generate codigo and prefijo from name
      const codigo = nombre
        .toUpperCase()
        .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        .replace(/[^A-Z0-9]/g, "_")
        .substring(0, 20)
      const prefijoOrden = nombre
        .toUpperCase()
        .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        .replace(/[^A-Z0-9]/g, "")
        .substring(0, 3)

      const res = await fetch("/api/tipos-dispositivo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ codigo, nombre, prefijoOrden: prefijoOrden || "OTR" }),
      })

      if (!res.ok) {
        const err = await res.json()
        throw new Error(err.error || "Error al crear tipo")
      }

      await refetchTipos()
      setValue("tipoDispositivo", codigo, { shouldValidate: true, shouldDirty: true })
      setShowNewTipo(false)
      setNewTipo("")
    } catch (error) {
      console.error("Error adding device type:", error)
      await showError(error instanceof Error ? error.message : "Error al agregar tipo")
    } finally {
      setSavingTipo(false)
    }
  }

  const handleAddCategoria = async () => {
    const nombre = newCategoria.trim()
    if (!nombre || !tipoDispositivo) return
    if (categoriasDisponibles.includes(nombre)) {
      setValue("categoria", nombre, { shouldValidate: true, shouldDirty: true })
      setShowNewCategoria(false)
      setNewCategoria("")
      return
    }

    setSavingCategoria(true)
    try {
      const tipo = tiposDispositivo.find(t => t.codigo === tipoDispositivo)
      if (!tipo) return

      const currentCats = tipo.config?.categoriasInventario || [...(categoriasPorTipo[tipoDispositivo] || categoriasPorTipo.TODOS)]
      const updatedConfig = {
        ...tipo.config,
        categoriasInventario: [...currentCats, nombre],
      }

      const res = await fetch(`/api/tipos-dispositivo/${tipo.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ config: updatedConfig }),
      })

      if (!res.ok) throw new Error("Error al guardar categoría")

      await refetchTipos()
      setValue("categoria", nombre, { shouldValidate: true, shouldDirty: true })
      setShowNewCategoria(false)
      setNewCategoria("")
    } catch (error) {
      console.error("Error adding category:", error)
      await showError("Error al agregar categoría")
    } finally {
      setSavingCategoria(false)
    }
  }

  const handleImagePick = async (file: File) => {
    if (!file.type.startsWith("image/")) {
      await showError("Seleccioná una imagen válida (JPG, PNG o WebP)")
      return
    }
    try {
      const compressed = await compressImage(file)
      setPendingFile(compressed)
      setRemoveExistingImage(false)
      const reader = new FileReader()
      reader.onloadend = () => setImagenPreview(reader.result as string)
      reader.readAsDataURL(compressed)
    } catch (err) {
      console.error("Error comprimiendo imagen:", err)
      await showError("Error al procesar la imagen")
    }
  }

  const handleImageRemove = () => {
    setPendingFile(null)
    setImagenPreview(null)
    setRemoveExistingImage(!!item?.imagenUrl)
    if (fileInputRef.current) fileInputRef.current.value = ""
  }

  // Sube la imagen pendiente (si hay) al endpoint dedicado. Requiere itemId.
  const uploadPendingImage = async (itemId: string) => {
    if (!pendingFile) return
    setUploadingImage(true)
    try {
      const formData = new FormData()
      formData.append("file", pendingFile)
      const res = await fetch(`/api/inventario/${itemId}/imagen`, {
        method: "POST",
        body: formData,
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || "Error al subir imagen")
      }
    } finally {
      setUploadingImage(false)
    }
  }

  // Guardar queda trabado mientras se lee el grupo, si no se pudo leer, o si lo que hay en pantalla no se puede guardar.
  const bloqueadoPorVariantes =
    permiteVariantes &&
    (variantes.cargando || (!!item?.grupoId && !variantes.agrupado) || (validezVariantes !== null && !validezVariantes.valida))

  // Al confirmar la combinación del producto promovido, el guardado sigue donde había quedado.
  useEffect(() => {
    if (!guardarTrasPromover) return
    setGuardarTrasPromover(false)
    if (variantes.estado.promocionId) formRef.current?.requestSubmit()
  }, [guardarTrasPromover, variantes.estado.promocionId])

  /** Cerrar con fotos de variantes sin subir se pierde: se pregunta antes. */
  const cerrar = async () => {
    if (permiteVariantes && fotos.idsConFotoPendiente().length > 0) {
      const confirmado = await confirm({
        title: "Hay fotos sin subir",
        description: "Si cerrás ahora, las fotos de las variantes que todavía no se subieron se pierden.",
        confirmText: "Cerrar igual",
        cancelText: "Seguir acá",
      })
      if (!confirmado) return
    }
    onClose()
  }

  /** Apagar las variantes de un grupo guardado: cada variante queda como un producto suelto. */
  const desagruparGrupo = async () => {
    const confirmado = await confirm({
      title: "Desagrupar las variantes",
      description:
        "Cada variante queda como un producto suelto, con su stock, su precio y su foto. No se borra nada. Los otros cambios de esta pantalla no se guardan.",
      confirmText: "Desagrupar",
      cancelText: "Seguir editando",
    })
    if (!confirmado) return
    const resultado = await variantes.desagrupar()
    if (!resultado.ok) {
      await showError(resultado.mensaje)
      return
    }
    clearDraft()
    onSuccess({ id: item?.id ?? "", codigo: item?.codigo ?? "", nombre: item?.nombre ?? "", precioCompra: null })
  }

  /** Guardar con variantes prendidas: un solo PUT del grupo, después las fotos por variante. */
  const guardarVariantes = async (data: InventarioFormData) => {
    // Un producto suelto que pasa a ser una variante: primero se pregunta cuál, y recién después se guarda.
    // Once the group exists (saved in this session) there is nothing left to promote.
    if (item && !item.grupoId && !variantes.estado.promocionId && !guardadoEnSesion.current) {
      setPromoviendo(true)
      return
    }
    const conStock = archivosConStock(variantes.estado)
    if (conStock.length > 0) {
      const detalle = conStock.map((a) => `${a.etiqueta} (${a.stock})`).join(", ")
      const confirmado = await confirm({
        title: "Archivar variantes con stock",
        description: `Se van a archivar: ${detalle}. El stock se conserva y, si volvés a agregar la combinación, se restaura.`,
        confirmText: "Archivar y guardar",
        cancelText: "Volver",
      })
      if (!confirmado) return
    }

    // La foto del producto pasa a la variante que lo representa: el producto promovido o la primera.
    if (pendingFile) {
      const destino = variantes.estado.promocionId ?? filasEnOrden(variantes.estado).find((f) => !f.archivar)?.id
      if (destino && !fotos.de(destino).pendiente) {
        const elegida = await fotos.elegir(destino, pendingFile)
        if (elegida.ok) {
          setPendingFile(null)
          setImagenPreview(null)
        }
      }
    }

    const compartidos = compartidosDe(data)
    const salida = await variantes.guardar({
      nombre: data.nombre,
      compartidos,
      compartidosPrevios: compartidosGuardados.current,
      depositoId: mostrarDeposito && depositoEfectivo && filasNuevasConStock ? depositoEfectivo : null,
      // A new group always says its currency; a saved one only when it changed.
      moneda: !variantes.agrupado || (data.moneda ?? null) !== monedaGuardada.current ? (data.moneda ?? null) : undefined,
    })
    if (salida.tipo !== "guardado") {
      const mensaje = salida.tipo === "pendiente" ? "Variantes todavía no está disponible. No se guardó nada." : salida.mensaje
      await showError(mensaje)
      return
    }

    // Ya está guardado: de acá en más un "Guardar" repite el mismo grupo y las mismas filas.
    guardadoEnSesion.current = true
    compartidosGuardados.current = compartidos
    const filas = filasEnOrden(variantes.estado)
    const { fallidas } = await fotos.subirTodas(filas.map((f) => ({ id: f.id, imagenUrl: f.imagenUrl, archivar: f.archivar })))
    // The currency commits with the save (one transaction on the server).
    monedaGuardada.current = data.moneda ?? null
    if (fallidas.length > 0) {
      // Los datos ya están guardados, así que el borrador no sirve más; el formulario sigue abierto para reintentar las fotos.
      clearDraft()
      const releido = await variantes.recargar()
      if (!releido) {
        await showError(`Se guardó el producto, pero ${textoDeFotos(fallidas.length).toLowerCase()} Además, no pudimos volver a leer las variantes: cerrá y volvé a abrir el producto.`)
        return
      }
      await showWarning(`Se guardó el producto. ${textoDeFotos(fallidas.length)}`)
      return
    }

    clearDraft()
    const principal = (variantes.estado.promocionId ? variantes.estado.filas[variantes.estado.promocionId] : undefined) ?? filas.find((f) => !f.archivar)
    onSuccess({
      id: principal?.id ?? "",
      codigo: principal?.codigo ?? "",
      nombre: data.nombre,
      precioCompra: null,
    })
  }

  const onSubmit = async (data: InventarioFormData) => {
    setLoading(true)
    try {
      if (variantesActivo) return await guardarVariantes(data)
      if (permiteVariantes && variantes.agrupado) return await desagruparGrupo()

      const url = item ? `/api/inventario/${item.id}` : "/api/inventario"
      const method = item ? "PUT" : "POST"

      // Fallback explícito de barcode: si RHF entregó null/undefined pero el
      // input visual tiene contenido (por setValue() programático del scanner
      // u otra interacción que no dispara setValueAs), leemos via watch() y
      // normalizamos antes de enviar.
      const barcodeFromWatch = (watch("barcode") || "").toString().trim()
      const normalizedBarcode = barcodeFromWatch.length > 0 ? barcodeFromWatch : null

      // El costo se manda solo si la fuente lo expuso. Cuando el item llega con
      // `precioCompra: null` el input arranca en 0 porque necesita un número —
      // pero ese 0 es "no lo recibí", no "vale cero". Como el payload se
      // spreadea entero y no hay filtro de campos sucios, mandarlo pisaría el
      // precio_compra real con cero. El PUT lo acepta opcional, así que
      // omitirlo deja la columna intacta.
      // `depositoId` sale de `rest` y vuelve solo en el alta (ver depositoAEnviar).
      const { precioCompra, stock, depositoId: _depositoId, moneda: monedaElegida, ivaTasa: ivaTasaElegida, ...rest } = data
      // El selector muestra "Ensamblado" por defecto aunque el valor siga en null;
      // el servidor exige tipo para un kit, así que se manda lo que se ve.
      if (rest.esKit && !rest.tipoKit) rest.tipoKit = "ENSAMBLADO"
      const costoField = costoCargado ? { precioCompra } : {}

      // En edicion el stock viaja solo si el operador lo cambio. El de `item` es
      // una foto de cuando se abrio la lista: reenviarlo tal cual hace que el PUT
      // lo trate como ajuste absoluto y pise las ventas hechas entre medio.
      const stockField = !item || stock !== item.stock ? { stock } : {}
      // The currency goes on every create; on an edit only when it changed (a variant may not change it).
      const monedaField = !item || (monedaElegida ?? null) !== monedaGuardada.current ? { moneda: monedaElegida ?? null } : {}

      // La tasa solo viaja con el select a la vista: oculto, el valor guardado no se toca. En una edición,
      // además, solo si cambió (un item que llegó sin la tasa no la pisa con null).
      const ivaField =
        ivaPorProductoVisible && (!item || (ivaTasaElegida ?? null) !== (item.ivaTasa ?? null))
          ? { ivaTasa: ivaTasaElegida ?? null }
          : {}

      const payload = item
        ? { ...rest, ...costoField, ...stockField, ...monedaField, ...ivaField, barcode: normalizedBarcode }
        : {
            ...rest,
            ...costoField,
            ...stockField,
            ...monedaField,
            ...ivaField,
            ...depositoAEnviar(Number(stock)),
            barcode: normalizedBarcode,
            codigo: generatedCode,
            descripcion: "",
          }

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })

      if (!res.ok) {
        const errorData = await res.json()
        // Si es error de código duplicado en item nuevo, regenerar código y reintentar
        if (!item && res.status === 400 && errorData.error?.includes("código")) {
          await fetchCode(data.categoria, data.tipoDispositivo)
          await showWarning("El código generado ya existía. Se generó uno nuevo, intentá guardar de nuevo.")
          return
        }
        await showError(errorData.error || "No se pudo guardar el ítem.")
        return
      }

      const savedItem = await res.json()
      const savedId = savedItem?.id || item?.id
      if (!savedId) {
        throw new Error("No se pudo obtener el id del ítem guardado")
      }

      // El item existe pero el servidor no pudo mover el stock al depósito
      // elegido: quedó en el principal. No es un error de guardado.
      if (savedItem?.advertencia) {
        await showWarning(
          "El producto se guardó, pero el stock quedó en el depósito principal. Podés pasarlo al otro depósito con una transferencia."
        )
      }

      // Manejo de imagen:
      //  - Si el usuario pidió quitar la existente, llamar DELETE
      //  - Si hay archivo pendiente, subirlo
      if (removeExistingImage && !pendingFile) {
        await fetch(`/api/inventario/${savedId}/imagen`, { method: "DELETE" }).catch(() => {})
      }
      if (pendingFile) {
        try {
          await uploadPendingImage(savedId)
        } catch (err) {
          console.error("Error subiendo imagen:", err)
          await showWarning("El ítem se guardó, pero no pudimos subir la imagen")
        }
      }

      // Solo en el camino exitoso. Los `return` de mas arriba (error de la API,
      // codigo duplicado a reintentar) dejan el borrador donde esta: es lo unico
      // irrecuperable de los dos lados.
      clearDraft()
      onSuccess({
        id: savedId,
        codigo: savedItem?.codigo ?? item?.codigo ?? "",
        nombre: savedItem?.nombre ?? item?.nombre ?? "",
        precioCompra: savedItem?.precioCompra ?? null,
      })
    } catch (error) {
      console.error("Error saving item:", error)
      await showError("No se pudo guardar el ítem.")
    } finally {
      setLoading(false)
    }
  }

  return (
    <Card>
      <CardHeader className="pb-4">
        <div className="flex items-center justify-between">
          <CardTitle>{item ? "Editar ítem" : "Nuevo ítem"}</CardTitle>
          <IconButton label="Cerrar" variant="ghost" onClick={cerrar}>
            <X className="h-4 w-4" />
          </IconButton>
        </div>
      </CardHeader>
      <CardContent>
        <form
          ref={formRef}
          onSubmit={handleSubmit(onSubmit)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return
            const t = e.target as HTMLElement
            const tag = t.tagName
            if (tag === "TEXTAREA") return
            if (tag === "BUTTON" && (t as HTMLButtonElement).type === "submit") return
            e.preventDefault()
          }}
          className="space-y-4"
        >
          {/* Primero el conflicto: el borrador se conserva, pero guardarlo
              reemplaza lo que guardó la otra persona. */}
          {recordChangedWhileEditing && <RecordChangedNotice />}
          {draftNoticeVisible && (
            <DraftRestoredNotice
              onDiscard={discardDraft}
              detail={detalleDelAviso || undefined}
            />
          )}

          {/* Fila con imagen + nombre */}
          <div className="flex gap-4 items-start">
            {/* Con variantes la foto es de cada variante (ver la sección), no del producto. */}
            {!variantesActivo && <div className="shrink-0">
              <Label className="mb-1 block">Imagen</Label>
              <div className="relative h-24 w-24 rounded-lg border-2 border-dashed border-border bg-muted/30 overflow-hidden flex items-center justify-center group">
                {imagenPreview ? (
                  <>
                    <img
                      src={imagenPreview}
                      alt="Vista previa"
                      className="h-full w-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={handleImageRemove}
                      data-touch-icon=""
                      // z-10: el selector de archivo ocupa todo el cuadro y tapaba el botón.
                      className="absolute top-1 right-1 z-10 h-6 w-6 rounded-full bg-destructive/90 text-destructive-foreground flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity"
                      title="Quitar imagen"
                      aria-label="Quitar imagen"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </>
                ) : (
                  <Package className="h-8 w-8 text-muted-foreground/50" />
                )}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="absolute inset-0 opacity-0 cursor-pointer"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) handleImagePick(file)
                  }}
                  title="Seleccionar imagen"
                />
              </div>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="mt-1 text-xs text-muted-foreground hover:text-foreground flex items-center gap-1"
              >
                <ImagePlus className="h-3 w-3" />
                {imagenPreview ? "Cambiar" : "Subir foto"}
              </button>
            </div>}
            <div className="flex-1">
              <Label htmlFor="nombre">Nombre *</Label>
              <Input
                id="nombre"
                {...register("nombre", { onBlur: () => checkDuplicates() })}
                placeholder={ejemplosTextos(rubro).producto}
                autoFocus
              />
              {errors.nombre && (
                <p className="text-sm text-destructive-text mt-1">
                  {errors.nombre.message}
                </p>
              )}
            </div>
          </div>

          {duplicates.length > 0 && (!item || (permiteVariantes && item.grupoId)) && (
            <div className="rounded-md border border-warning/40 bg-warning/10 p-3 space-y-2">
              <div className="flex items-start gap-2 text-sm">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-warning-text" />
                <div className="flex-1">
                  <p className="font-medium">
                    {duplicates.length === 1
                      ? "Posible duplicado: hay un producto con nombre similar."
                      : `Posibles duplicados: ${duplicates.length} productos con nombre similar.`}
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Revisá si es el mismo. Podés sumar stock al existente, editarlo, o crear uno nuevo igualmente.
                  </p>
                </div>
              </div>
              <ul className="space-y-1.5">
                {duplicates.map((match) => (
                  <li
                    key={match.id}
                    className="flex flex-col sm:flex-row sm:items-center gap-2 rounded border bg-background p-2 text-sm"
                  >
                    <div className="flex-1 min-w-0">
                      <div className="font-medium truncate">{match.nombre}</div>
                      <div className="text-xs text-muted-foreground">
                        {match.codigo} · {match.tipoDispositivo} / {match.categoria} · Stock: {match.stock}
                        {match.proveedor ? ` · ${match.proveedor}` : ""}
                      </div>
                    </div>
                    <div className="flex gap-1.5 shrink-0">
                      {!item && (
                        <Button
                          type="button"
                          size="sm"
                          variant="default"
                          className="h-8 gap-1"
                          onClick={() => handleConsolidate(match)}
                          disabled={consolidating !== null}
                        >
                          {consolidating === match.id ? (
                            <AroCarga className="h-3.5 w-3.5" />
                          ) : (
                            <PlusCircle className="h-3.5 w-3.5" />
                          )}
                          Sumar stock
                        </Button>
                      )}
                      {onEditExisting && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-8 gap-1"
                          onClick={() => handleEditExisting(match)}
                          disabled={consolidating !== null}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Editar este
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="tipoDispositivo">Tipo *</Label>
              {showNewTipo ? (
                <div className="flex gap-1.5">
                  <Input
                    id="tipoDispositivo"
                    value={newTipo}
                    onChange={(e) => setNewTipo(e.target.value)}
                    placeholder="Ej: Drone, Cafetera..."
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key === "Enter") { e.preventDefault(); handleAddTipo() }
                      if (e.key === "Escape") { setShowNewTipo(false); setNewTipo("") }
                    }}
                    disabled={savingTipo}
                  />
                  <IconButton
                    label="Guardar tipo"
                    type="button"
                    variant="ghost"
                    className="shrink-0 h-9 w-9"
                    onClick={handleAddTipo}
                    loading={savingTipo}
                    disabled={!newTipo.trim()}
                  >
                    <Check className="h-4 w-4" />
                  </IconButton>
                  <IconButton
                    label="Cancelar nuevo tipo"
                    type="button"
                    variant="ghost"
                    className="shrink-0 h-9 w-9"
                    onClick={() => { setShowNewTipo(false); setNewTipo("") }}
                    disabled={savingTipo}
                  >
                    <X className="h-4 w-4" />
                  </IconButton>
                </div>
              ) : (
                <div className="flex gap-1.5">
                  <Select
                    value={tipoDispositivo || ""}
                    onValueChange={ignoreSelectEcho((value) =>
                      setValue("tipoDispositivo", value, { shouldValidate: true, shouldDirty: true })
                    )}
                    disabled={tiposLoading}
                  >
                    <SelectTrigger id="tipoDispositivo">
                      <SelectValue placeholder={tiposLoading ? "Cargando tipos..." : "Seleccionar..."} />
                    </SelectTrigger>
                    <SelectContent>
                      {tiposDispositivo.map((tipo) => (
                        <SelectItem key={tipo.id} value={tipo.codigo}>
                          {tipo.nombre}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    className="shrink-0 h-9 w-9"
                    onClick={() => setShowNewTipo(true)}
                    title="Agregar tipo"
                    aria-label="Agregar tipo"
                  >
                    <Plus className="h-4 w-4" />
                  </Button>
                </div>
              )}
              {errors.tipoDispositivo && (
                <p className="text-sm text-destructive-text mt-1">
                  {errors.tipoDispositivo.message}
                </p>
              )}
              {tiposError && (
                <button type="button" className="text-left text-sm text-destructive-text mt-1 underline" onClick={refetchTipos}>
                  No pudimos cargar los tipos. Tocá para reintentar.
                </button>
              )}
            </div>

            <div>
              <Label htmlFor="categoria">Categoría *</Label>
              {showNewCategoria ? (
                <div className="flex gap-1.5">
                  <Input
                    id="categoria"
                    value={newCategoria}
                    onChange={(e) => setNewCategoria(e.target.value)}
                    placeholder="Nueva categoría..."
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key === "Enter") { e.preventDefault(); handleAddCategoria() }
                      if (e.key === "Escape") { setShowNewCategoria(false); setNewCategoria("") }
                    }}
                    disabled={savingCategoria}
                  />
                  <IconButton
                    label="Guardar categoría"
                    type="button"
                    variant="ghost"
                    className="shrink-0 h-9 w-9"
                    onClick={handleAddCategoria}
                    loading={savingCategoria}
                    disabled={!newCategoria.trim()}
                  >
                    <Check className="h-4 w-4" />
                  </IconButton>
                  <IconButton
                    label="Cancelar nueva categoría"
                    type="button"
                    variant="ghost"
                    className="shrink-0 h-9 w-9"
                    onClick={() => { setShowNewCategoria(false); setNewCategoria("") }}
                    disabled={savingCategoria}
                  >
                    <X className="h-4 w-4" />
                  </IconButton>
                </div>
              ) : (
                <div className="flex gap-1.5">
                  <Select
                    value={watch("categoria") || ""}
                    onValueChange={ignoreSelectEcho((value) =>
                      setValue("categoria", value, { shouldValidate: true, shouldDirty: true })
                    )}
                    disabled={!tipoDispositivo}
                  >
                    <SelectTrigger id="categoria">
                      <SelectValue placeholder={tipoDispositivo ? "Seleccionar..." : "Elegí tipo primero"} />
                    </SelectTrigger>
                    <SelectContent>
                      {categoriasDisponibles.map((cat) => (
                        <SelectItem key={cat} value={cat}>
                          {cat}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    className="shrink-0 h-9 w-9"
                    onClick={() => setShowNewCategoria(true)}
                    disabled={!tipoDispositivo}
                    title="Agregar categoría"
                    aria-label="Agregar categoría"
                  >
                    <Plus className="h-4 w-4" />
                  </Button>
                </div>
              )}
              {errors.categoria && (
                <p className="text-sm text-destructive-text mt-1">
                  {errors.categoria.message}
                </p>
              )}
            </div>
          </div>

          {configMoneda && (configMoneda.habilitada || moneda !== null) && (
            <div className="sm:w-1/3">
              <SelectorMoneda value={moneda} onChange={pedirMoneda} disabled={monedaBloqueada} />
              {monedaDeVariante ? (
                <p className="text-xs text-muted-foreground mt-1">La moneda se cambia desde el grupo de variantes.</p>
              ) : monedaSinCosto ? (
                <p className="text-xs text-muted-foreground mt-1">Para cambiar la moneda tenés que poder ver los costos</p>
              ) : null}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              {variantesActivo ? (
                <>
                  <Label htmlFor="stock-total">Stock total</Label>
                  <Input id="stock-total" type="text" readOnly value={stockTotal(variantes.estado)} className="bg-muted/40" />
                </>
              ) : (
                <>
                  <Label htmlFor="stock">Stock *</Label>
                  <Input
                    id="stock"
                    type="text"
                    inputMode="numeric"
                    {...register("stock", { valueAsNumber: true })}
                    min={0}
                  />
                  {errors.stock && (
                    <p className="text-sm text-destructive-text mt-1">
                      {errors.stock.message}
                    </p>
                  )}
                </>
              )}
            </div>

            <div>
              {costoCargado ? (
                <>
                  <Label htmlFor="precioCompra">{variantesActivo ? "Costo base" : "Costo *"}</Label>
                  <Input
                    id="precioCompra"
                    type="text"
                    inputMode="decimal"
                    step="0.01"
                    {...register("precioCompra", { setValueAs: (v: string) => parseMoneyInput(v) })}
                    min={0}
                    placeholder="0.00"
                  />
                  {errors.precioCompra && (
                    <p className="text-sm text-destructive-text mt-1">
                      {errors.precioCompra.message}
                    </p>
                  )}
                  {moneda !== null && Number.isFinite(precioCompraActual) && (
                    <EquivalenteLocal monto={precioCompraActual} moneda={moneda} />
                  )}
                </>
              ) : (
                // El item llegó sin costo. El input necesita un número y
                // arrancaría en 0, así que mostrarlo le inventa un precio al
                // operador: un 0 se lee como gratis. Se oculta y se explica,
                // igual que inventario-list muestra "—" para este mismo null.
                <>
                  <Label className="text-muted-foreground">Costo</Label>
                  <p className="text-sm text-muted-foreground mt-1">
                    Sin permiso para ver el costo. El valor guardado no se modifica.
                  </p>
                </>
              )}
            </div>

            <div>
              <Label htmlFor="precioVenta">{variantesActivo ? "Precio base" : "Precio de venta *"}</Label>
              <Input
                id="precioVenta"
                type="text"
                inputMode="decimal"
                step="0.01"
                {...register("precioVenta", { setValueAs: (v: string) => parseMoneyInput(v) })}
                min={0}
                placeholder="0.00"
              />
              {errors.precioVenta && (
                <p className="text-sm text-destructive-text mt-1">
                  {errors.precioVenta.message}
                </p>
              )}
              {moneda !== null && Number.isFinite(precioVentaActual) && (
                <EquivalenteLocal monto={precioVentaActual} moneda={moneda} />
              )}
            </div>
          </div>

          <DialogoCambioMoneda
            open={monedaPedida !== null}
            de={moneda}
            a={monedaPedida?.a ?? null}
            puedeConvertir={cotizacionCambio !== null && !hayArchivadas}
            motivoSinConvertir={
              hayArchivadas ? "Hay variantes archivadas: restauralas o eliminalas para convertir" : "No hay cotización disponible"
            }
            onConvertir={convertirMoneda}
            onMantener={mantenerMoneda}
            onCancelar={() => setMonedaPedida(null)}
          />

          {permiteVariantes && (
            <VariantesSection
              estado={variantes.estado}
              dispatch={variantes.dispatch}
              motivoDeshabilitado={variantes.motivoDeshabilitado}
              alAjustarStock={() => void variantes.recargar()}
              guardando={loading || variantes.cargando}
              fotos={fotos}
              alSumarExistentes={item?.grupoId ? undefined : () => void abrirSumarExistentes()}
            />
          )}
          {permiteVariantes && (
            <>
              <ElegirExistentesDialog
                open={sumando === "elegir"}
                incluir={item && !item.grupoId ? item : null}
                onClose={() => setSumando(null)}
                onElegidos={(elegidos) => setSumando(elegidos)}
              />
              <AgruparDialog
                open={Array.isArray(sumando)}
                items={Array.isArray(sumando) ? sumando : []}
                onClose={() => setSumando(null)}
                onAgrupado={() => {
                  // Los productos quedaron agrupados: lo que se estaba cargando ya no hace falta.
                  clearDraft()
                  setSumando(null)
                  onSuccess()
                }}
              />
            </>
          )}
          {permiteVariantes && item && !item.grupoId && (
            <PromoverDialog
              open={promoviendo}
              item={{ id: item.id, nombre: item.nombre, stock: item.stock }}
              estado={variantes.estado}
              alConfirmar={(filaId) => {
                setPromoviendo(false)
                variantes.dispatch({ tipo: "promover", item: itemPromovido(item), filaId })
                setGuardarTrasPromover(true)
              }}
              alCancelar={() => setPromoviendo(false)}
            />
          )}

          {/* Proveedor */}
          <div>
            <Label htmlFor="proveedor">Proveedor</Label>
            <Select
              value={watch("proveedorId") || "none"}
              onValueChange={ignoreSelectEcho((value) =>
                setValue("proveedorId", value === "none" ? null : value, {
                  shouldDirty: true,
                })
              )}
            >
              <SelectTrigger id="proveedor">
                <SelectValue placeholder="Sin proveedor" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Sin proveedor</SelectItem>
                {proveedores
                  .filter((p) => p.activo !== false)
                  .map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.nombre}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
            {errorProveedores && proveedores.length === 0 && (
              <p role="alert" className="mt-1 text-sm text-destructive-text">
                No pudimos cargar los proveedores. Podés guardar y asignarlo después.
              </p>
            )}
          </div>

          {/* Stock thresholds (collapsible). Con variantes cada una trae los suyos. */}
          {!variantesActivo && <div>
            <button
              type="button"
              className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors"
              onClick={() => setShowStockConfig(!showStockConfig)}
            >
              {showStockConfig ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              Configuración de stock
            </button>
            {showStockConfig && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-2">
                <div>
                  <Label htmlFor="stockMinimo">Stock mínimo</Label>
                  <Input
                    id="stockMinimo"
                    type="text"
                    inputMode="numeric"
                    {...register("stockMinimo", {
                      setValueAs: (v: string) => v === "" || v === null ? null : parseCantidad(v) ?? NaN,
                    })}
                    min={0}
                    placeholder="Auto"
                  />
                </div>
                <div>
                  <Label htmlFor="stockMaximo">Stock máximo</Label>
                  <Input
                    id="stockMaximo"
                    type="text"
                    inputMode="numeric"
                    {...register("stockMaximo", {
                      setValueAs: (v: string) => v === "" || v === null ? null : parseCantidad(v) ?? NaN,
                    })}
                    min={0}
                    placeholder="Sin límite"
                  />
                </div>
                <div>
                  <Label htmlFor="puntoReorden">Punto de reorden</Label>
                  <Input
                    id="puntoReorden"
                    type="text"
                    inputMode="numeric"
                    {...register("puntoReorden", {
                      setValueAs: (v: string) => v === "" || v === null ? null : parseCantidad(v) ?? NaN,
                    })}
                    min={0}
                    placeholder="Auto"
                  />
                </div>
              </div>
            )}
          </div>}

          {errorDepositos && depositos.length === 0 && (
            <p role="alert" className="text-sm text-destructive-text">
              No pudimos cargar los depósitos: el stock inicial va al principal.
            </p>
          )}

          {mostrarDeposito && (
            <div className="space-y-1.5">
              <Label htmlFor="deposito">Depósito del stock inicial</Label>
              <Select
                value={depositoEfectivo ?? ""}
                disabled={!hayStockInicial}
                onValueChange={ignoreSelectEcho((value) =>
                  setValue("depositoId", value, { shouldDirty: true })
                )}
              >
                <SelectTrigger id="deposito">
                  <SelectValue placeholder="Elegí un depósito" />
                </SelectTrigger>
                <SelectContent>
                  {depositosActivos.map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      {d.nombre}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {hayStockInicial
                  ? "Acá se guarda el stock que cargás ahora."
                  : "Cargá un stock mayor a 0 para elegir dónde se guarda."}
              </p>
            </div>
          )}

          {!variantesActivo && <div className="space-y-1.5">
            <Label htmlFor="ubicacion" className="flex items-center gap-1.5 text-sm font-medium">
              <MapPin className="h-3.5 w-3.5 text-muted-foreground" />
              Ubicación en depósito
            </Label>
            <Input
              id="ubicacion"
              {...register("ubicacion", {
                setValueAs: (v: string) => v === "" || v === null ? null : v,
              })}
              placeholder="Ej: Rack 1 / Fila 2 / Columna 3"
              maxLength={200}
            />
            <p className="text-xs text-muted-foreground">
              Dónde está físicamente el repuesto en tu depósito.
            </p>
            {errors.ubicacion && (
              <p className="text-sm text-destructive-text">{errors.ubicacion.message}</p>
            )}
          </div>}

          {!variantesActivo && <div>
            <Label htmlFor="barcode">Código de barras</Label>
            <Input
              id="barcode"
              {...register("barcode", {
                setValueAs: (v: string) => {
                  if (v === null || v === undefined) return null
                  const t = String(v).trim()
                  return t === "" ? null : t
                },
              })}
              placeholder="Escanear o ingresar código de barras"
              inputMode="text"
              autoComplete="off"
            />
            {(() => {
              const v = (watch("barcode") || "").trim()
              if (!v) return null
              const err = validateBarcode(v)
              if (err) {
                const label = err.kind === "invalid_ean13" ? "EAN-13" : err.kind === "invalid_ean8" ? "EAN-8" : "UPC-A"
                return (
                  <div className="mt-1 rounded-md border border-warning/40 bg-warning/10 px-2 py-1.5 text-xs text-warning-text">
                    El último dígito no coincide con un {label}. Probá con:{" "}
                    <button
                      type="button"
                      className="font-mono underline hover:opacity-80"
                      onClick={() => setValue("barcode", err.expected, { shouldDirty: true, shouldValidate: true })}
                    >
                      {err.expected}
                    </button>
                    . Si es un código interno, guardalo así.
                  </div>
                )
              }
              if (/^\d{12}$/.test(v)) {
                const check = computeEAN13CheckDigit(v)
                if (check) {
                  return (
                    <p className="text-xs text-muted-foreground mt-1">
                      12 dígitos detectados. Para EAN-13 agregá dígito verificador:{" "}
                      <button
                        type="button"
                        className="font-mono underline text-primary hover:text-primary/80"
                        onClick={() => setValue("barcode", v + check, { shouldDirty: true, shouldValidate: true })}
                      >
                        {v + check}
                      </button>
                    </p>
                  )
                }
              }
              return null
            })()}
          </div>}

          {/* Warranty default */}
          <div>
            <Label htmlFor="diasGarantiaDefault">Días de garantía por defecto</Label>
            <Input
              id="diasGarantiaDefault"
              type="text"
              inputMode="numeric"
              {...register("diasGarantiaDefault", {
                setValueAs: (v: string) => {
                  if (v === "" || v === null || v === undefined) return null
                  const n = parseInt(v, 10)
                  return isNaN(n) ? null : n
                },
              })}
              min={0}
              placeholder="Valor de la organización"
            />
            <p className="text-xs text-muted-foreground mt-1">
              Días de garantía pre-cargados al agregar este producto en el POS. Dejalo vacío para usar el valor de la organización.
            </p>
          </div>

          {/* Tasa de IVA propia: solo si el negocio discrimina IVA o factura como Responsable Inscripto */}
          {ivaPorProductoVisible && (
            <div>
              <Label htmlFor="ivaTasa">IVA</Label>
              <SelectorIvaProducto
                id="ivaTasa"
                value={watch("ivaTasa") ?? null}
                onChange={(tasa) => setValue("ivaTasa", tasa, { shouldDirty: true })}
              />
              <p className="text-xs text-muted-foreground mt-1">
                Si este producto lleva una tasa distinta a la del negocio, elegila acá.
              </p>
            </div>
          )}

          {/* Seguimiento avanzado: opcional por ítem */}
          <details className="border rounded-md">
            <summary className="cursor-pointer text-sm font-medium px-3 py-2 hover:bg-muted/40">
              Seguimiento avanzado
            </summary>
            <div className="p-3 space-y-2 border-t">
              <p className="text-xs text-muted-foreground">
                Activá solo las funciones que vas a usar. Cada una suma su opción en el menú del ítem.
              </p>
              <label className="flex items-center justify-between gap-3 p-2 rounded hover:bg-muted/30 cursor-pointer">
                <div>
                  <div className="text-sm">Seguir lotes y vencimientos</div>
                  <div className="text-xs text-muted-foreground">Cada entrada lleva número de lote y fecha de vencimiento.</div>
                </div>
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  {...register("trackeaLotes")}
                />
              </label>
              <label className="flex items-center justify-between gap-3 p-2 rounded hover:bg-muted/30 cursor-pointer">
                <div>
                  <div className="text-sm">Seguir números de serie</div>
                  <div className="text-xs text-muted-foreground">Cada unidad lleva su número de serie. Sirve para las garantías.</div>
                </div>
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  {...register("trackeaSeries")}
                />
              </label>
              <label className="flex items-center justify-between gap-3 p-2 rounded hover:bg-muted/30 cursor-pointer">
                <div>
                  <div className="text-sm">Es kit / combo</div>
                  <div className="text-xs text-muted-foreground">Se arma con otros ítems del inventario.</div>
                </div>
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  disabled={variantesActivo}
                  {...register("esKit")}
                />
              </label>
              {watch("esKit") && (
                <div className="pl-3">
                  <Label htmlFor="inventario-form-tipo-de-kit" className="text-xs">Tipo de kit</Label>
                  <Select
                    value={watch("tipoKit") ?? "ENSAMBLADO"}
                    onValueChange={ignoreSelectEcho((v) =>
                      setValue("tipoKit", v as "ENSAMBLADO" | "VIRTUAL", { shouldDirty: true })
                    )}
                  >
                    <SelectTrigger id="inventario-form-tipo-de-kit" className="mt-1"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ENSAMBLADO">Ensamblado (stock propio)</SelectItem>
                      <SelectItem value="VIRTUAL">Virtual (sin stock propio)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
          </details>

          <FormActionBar className="pt-2">
            <Button type="button" variant="outline" onClick={cerrar}>
              Cancelar
            </Button>
            <Button type="submit" disabled={loading || uploadingImage || (!item && !generatedCode) || bloqueadoPorVariantes}>
              {uploadingImage ? "Subiendo imagen..." : loading ? "Guardando..." : "Guardar"}
            </Button>
          </FormActionBar>
        </form>
      </CardContent>
    </Card>
  )
}
