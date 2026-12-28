"use client"

import { useTerminologia } from "@/contexts/currency-context"
import { textosEquipo, type TextosEquipo } from "@/lib/textos-equipo"

/** Las palabras del negocio para nombrar lo que repara. Ver lib/textos-equipo.ts. */
export function useTextosEquipo(): TextosEquipo {
  return textosEquipo(useTerminologia())
}
