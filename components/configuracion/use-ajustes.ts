import { useMemo } from "react"
import useSWR from "swr"
import { AJUSTES, type Ajuste, type RequisitoAjuste } from "@/components/configuracion/ajustes"
import { useTextosEquipo } from "@/hooks/use-textos-equipo"
import { leerApi } from "@/lib/pedir-api"

/**
 * Los ajustes que esta organización puede usar. `activo` evita pedir la
 * disponibilidad hasta que haga falta (y a quien no es administrador). Sin
 * respuesta, lo que depende del plan o del país no se ofrece.
 */
export function useAjustes(activo: boolean): Ajuste[] {
  const { equipo } = useTextosEquipo()
  const { data } = useSWR<Partial<Record<RequisitoAjuste, boolean>>>(
    activo ? "/api/configuracion/disponible" : null,
    leerApi,
    { revalidateOnFocus: false }
  )
  return useMemo(
    () =>
      activo
        ? AJUSTES.filter((a) => !a.requiere || data?.[a.requiere] === true).map((a) => ({
            ...a,
            titulo: a.titulo.replace("{equipo}", equipo),
          }))
        : [],
    [activo, data, equipo]
  )
}
