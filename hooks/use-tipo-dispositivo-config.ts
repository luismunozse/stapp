"use client"

import { useMemo } from "react"
import { FALLBACK_CONFIG } from "@/lib/tipos-dispositivo-defaults"
import { configDeTipo } from "@/lib/rubros/config-tipo"
import type { TipoDispositivoConfig, CampoExtra } from "@/types"

interface TipoOption {
  codigo: string
  nombre: string
  config?: TipoDispositivoConfig | null
}

/**
 * Lo que se pide mientras no se eligió el tipo: solo lo que sirve para
 * cualquier equipo. El identificador (IMEI, patente, serie), el código de
 * acceso, las fallas sugeridas y los accesorios dependen del tipo, así que
 * aparecen recién al elegirlo.
 */
const SIN_TIPO: TipoDispositivoConfig = {
  campos: {
    imei: { visible: false },
    password: { visible: false },
    color: { visible: true },
    marca: { visible: true },
  },
  camposExtra: [],
  accesorios: [],
  problemasComunes: [],
  marcas: [],
}

/**
 * Resuelve el config efectivo de un tipo de dispositivo y sus derivados.
 * Compartido por el alta de una orden y por la recepción múltiple, donde se
 * usa una vez por equipo.
 */
export function useTipoDispositivoConfig(tipos: TipoOption[], codigoSeleccionado: string) {
  return useMemo(() => {
    const config = codigoSeleccionado ? configDeTipo(codigoSeleccionado, tipos) : SIN_TIPO

    return {
      config,
      accesoriosDisponibles: config.accesorios || FALLBACK_CONFIG.accesorios!,
      problemasComunes: config.problemasComunes || FALLBACK_CONFIG.problemasComunes!,
      marcasDisponibles: config.marcas || [],
      camposExtra: (config.camposExtra || []) as CampoExtra[],
      showImei: config.campos?.imei?.visible !== false,
      showPassword: config.campos?.password?.visible !== false,
      showColor: config.campos?.color?.visible !== false,
      showMarca: config.campos?.marca?.visible !== false,
    }
  }, [tipos, codigoSeleccionado])
}
