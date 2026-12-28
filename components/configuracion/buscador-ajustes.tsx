"use client"

import { useId, useState } from "react"
import { useRouter } from "next/navigation"
import { ChevronRight, Search } from "lucide-react"
import { Input } from "@/components/ui/input"
import { coincideAjuste, hrefDeAjuste, mostrarAjusteAca, type Ajuste } from "@/components/configuracion/ajustes"
import { CONFIG_TABS } from "@/components/configuracion/config-tabs"
import { useAjustes } from "@/components/configuracion/use-ajustes"
import { confirmarSalida } from "@/lib/cambios-sin-guardar"

const MAXIMO = 6

/** Buscador de ajustes de Configuración: por nombre o por cómo lo diría el dueño del taller. */
export function BuscadorAjustes() {
  const router = useRouter()
  const listaId = useId()
  const [consulta, setConsulta] = useState("")
  const ajustes = useAjustes(true)
  const escribio = consulta.trim().length > 0
  const encontrados = escribio ? ajustes.filter((a) => coincideAjuste(a, consulta)).slice(0, MAXIMO) : []

  const ir = async (ajuste: Ajuste) => {
    setConsulta("")
    if (mostrarAjusteAca(ajuste)) return
    if (await confirmarSalida()) router.push(hrefDeAjuste(ajuste))
  }

  return (
    <div className="max-w-2xl">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          type="search"
          value={consulta}
          onChange={(e) => setConsulta(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && encontrados[0]) void ir(encontrados[0])
            if (e.key === "Escape") setConsulta("")
          }}
          placeholder="Buscar un ajuste: logo, impresora, IVA…"
          aria-label="Buscar un ajuste"
          aria-controls={listaId}
          autoComplete="off"
          className="pl-9"
        />
      </div>
      <div id={listaId} aria-live="polite">
        {escribio && encontrados.length === 0 && (
          <p className="px-1 pt-2 text-sm text-muted-foreground">No hay ningún ajuste que se llame así.</p>
        )}
        {encontrados.length > 0 && (
          <ul className="mt-2 divide-y rounded-lg border bg-card">
            {encontrados.map((a) => (
              <li key={a.id}>
                <button
                  type="button"
                  onClick={() => void ir(a)}
                  className="flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <span className="min-w-0 flex-1 font-medium">{a.titulo}</span>
                  {a.tab && (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {CONFIG_TABS.find((t) => t.value === a.tab)?.label}
                    </span>
                  )}
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
