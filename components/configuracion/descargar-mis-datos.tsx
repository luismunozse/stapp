"use client"

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"
import { Download } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { AroCarga } from "@/components/ui/spinner"
import { nombreDeDescarga } from "@/lib/account-deletion/nombre-descarga"
import { isNativePlatform } from "@/lib/capacitor"
import { leerApi, mensajeDeError, pedirApi } from "@/lib/pedir-api"

interface ListaDeArchivos {
  archivos: number
  bytes: number
  partes: Array<{ n: number; archivos: number; bytes: number }>
}

const FALLO_PLANILLAS = "No pudimos descargar las planillas. Probá de nuevo en un momento."
const sinCambios = () => () => {}
const urlParte = (n: number) => `/api/account/export/archivos/parte?n=${n}`

function peso(bytes: number): string {
  const mb = Math.round(bytes / (1024 * 1024))
  return mb < 1 ? "menos de 1 MB" : `${mb} MB`
}

function Planillas() {
  const [bajando, setBajando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // El estado llega un render tarde: la ref frena un segundo clic en el mismo tick.
  const enCurso = useRef(false)

  const descargar = async () => {
    if (enCurso.current) return
    enCurso.current = true
    setBajando(true)
    setError(null)
    try {
      const res = await pedirApi("/api/account/export", undefined, FALLO_PLANILLAS)
      const blob = await res.blob()
      // Import dinámico: csv-export arrastra exceljs y solo hace falta al descargar.
      const { triggerDownload } = await import("@/lib/csv-export")
      await triggerDownload(blob, nombreDeDescarga(res, "respaldo.zip"))
    } catch (err) {
      setError(mensajeDeError(err, FALLO_PLANILLAS))
    } finally {
      enCurso.current = false
      setBajando(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Datos del taller</CardTitle>
        <CardDescription>
          Un ZIP con planillas que se abren con Excel: clientes, órdenes con su historial, presupuestos, garantías, inventario,
          ventas, facturas, caja y proveedores.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Button type="button" onClick={descargar} disabled={bajando}>
          {bajando ? <AroCarga className="mr-2 h-4 w-4" /> : <Download className="mr-2 h-4 w-4" />}
          {bajando ? "Preparando…" : "Descargar planillas"}
        </Button>
        {error && (
          <p role="alert" className="text-sm text-destructive-text">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  )
}

function FotosYArchivos() {
  // null en el servidor: ahí no se sabe si es la app.
  const enApp = useSyncExternalStore<boolean | null>(sinCambios, isNativePlatform, () => null)
  const [lista, setLista] = useState<ListaDeArchivos | null>(null)
  const [error, setError] = useState<unknown>(null)

  const leer = useCallback(
    () =>
      leerApi("/api/account/export/archivos")
        .then((datos: ListaDeArchivos) => {
          setLista(datos)
          setError(null)
        })
        .catch(setError),
    []
  )

  useEffect(() => {
    if (enApp === false) void leer()
  }, [enApp, leer])

  const contenido = () => {
    if (enApp) {
      return (
        <p className="text-sm text-muted-foreground">
          Son archivos grandes: descargalos desde el navegador de una computadora, entrando a STApp con tu usuario.
        </p>
      )
    }
    if (error) return <ErrorDeCarga que="tus archivos" error={error} onReintentar={leer} />
    if (!lista) {
      return (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <AroCarga className="h-4 w-4" /> Calculando cuánto pesan…
        </p>
      )
    }
    if (lista.partes.length === 0) return <p className="text-sm text-muted-foreground">Todavía no tenés fotos ni archivos.</p>

    const total = lista.partes.length
    return (
      <div className="space-y-3">
        <p className="text-sm">
          {lista.archivos.toLocaleString("es-AR")} {lista.archivos === 1 ? "archivo" : "archivos"}, {peso(lista.bytes)} en total
          {total > 1 && `, en ${total} partes`}.
        </p>
        {/* Links y no fetch: el navegador guarda directo en el disco y muestra el avance. */}
        <ul className="space-y-2">
          {lista.partes.map((parte) => (
            <li key={parte.n} className="flex flex-wrap items-center justify-between gap-2">
              {total > 1 && (
                <span className="text-sm text-muted-foreground">
                  Parte {parte.n} de {total} · {peso(parte.bytes)}
                </span>
              )}
              <Button asChild variant="outline">
                <a href={urlParte(parte.n)} download aria-label={total > 1 ? `Descargar parte ${parte.n} de ${total}` : undefined}>
                  <Download className="mr-2 h-4 w-4" />
                  {total > 1 ? "Descargar" : "Descargar fotos y archivos"}
                </a>
              </Button>
            </li>
          ))}
        </ul>
        <p className="text-sm text-muted-foreground">
          {total > 1
            ? "Pueden tardar unos minutos. Si una parte se corta, volvé a bajar solo esa."
            : "Puede tardar unos minutos. Si se corta, volvé a bajarla."}
        </p>
      </div>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Fotos y archivos</CardTitle>
        <CardDescription>
          Una carpeta por orden, con sus fotos y firmas. También las fotos del inventario, los comprobantes de gastos y los
          adjuntos de proveedores.
        </CardDescription>
      </CardHeader>
      <CardContent>{contenido()}</CardContent>
    </Card>
  )
}

/** Todo lo que un administrador se puede llevar de su taller. Funciona en cualquier plan y con la cuenta bloqueada. */
export function DescargarMisDatos() {
  return (
    <div className="space-y-4">
      <Planillas />
      <FotosYArchivos />
    </div>
  )
}
