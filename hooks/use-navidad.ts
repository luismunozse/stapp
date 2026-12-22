"use client"

import { useSyncExternalStore } from "react"
import { esNavidad } from "@/lib/navidad"

const sinSuscripcion = () => () => {}
const enNavegador = () => esNavidad(new Date())
// La landing es estática: el HTML guardado puede ser de otra fecha, así que el
// servidor nunca decora y el navegador decide al hidratar.
const enServidor = () => false

export function useNavidad(): boolean {
  return useSyncExternalStore(sinSuscripcion, enNavegador, enServidor)
}
