/**
 * Ejemplos de marca y modelo para los formularios. Mandan los del tipo elegido;
 * sin tipo (o con uno creado por el negocio) van los del rubro, y si tampoco se
 * sabe el rubro, un texto neutro. Es solo ayuda visual: nunca se guarda.
 */
export interface EjemplosEquipo {
  marca: string
  modelo: string
}

const NEUTRO: EjemplosEquipo = { marca: "Marca del equipo", modelo: "Modelo del equipo" }

const POR_TIPO: Record<string, EjemplosEquipo> = {
  CELULAR: { marca: "Ej: Apple, Samsung", modelo: "Ej: iPhone 13 Pro, Galaxy A54" },
  COMPUTADORA: { marca: "Ej: Dell, HP", modelo: "Ej: Latitude 5520, Pavilion 15" },
  TABLET: { marca: "Ej: Apple, Samsung", modelo: "Ej: iPad Air, Galaxy Tab A8" },
  CONSOLA: { marca: "Ej: Sony PlayStation, Nintendo", modelo: "Ej: PS5 Slim, Switch OLED" },
  SMARTWATCH: { marca: "Ej: Apple, Garmin", modelo: "Ej: Watch SE, Forerunner 55" },
  IMPRESORA: { marca: "Ej: Epson, HP", modelo: "Ej: L3250, LaserJet M110" },
  HELADERA: { marca: "Ej: Samsung, Whirlpool", modelo: "Ej: RT38, WRM45" },
  LAVARROPAS: { marca: "Ej: Drean, LG", modelo: "Ej: Next 8.14, WM85" },
  AIRE_ACONDICIONADO: { marca: "Ej: Surrey, Carrier", modelo: "Ej: Split 3000 frigorías" },
  ELECTRODOMESTICO: { marca: "Ej: Philips, Atma", modelo: "Ej: Microondas 20 L" },
  AUTO: { marca: "Ej: Ford, Volkswagen", modelo: "Ej: Fiesta, Gol Trend" },
  CAMIONETA: { marca: "Ej: Toyota, Ford", modelo: "Ej: Hilux, Ranger" },
  UTILITARIO: { marca: "Ej: Renault, Fiat", modelo: "Ej: Kangoo, Fiorino" },
  MOTO: { marca: "Ej: Honda, Yamaha", modelo: "Ej: Wave 110, FZ 25" },
  BICICLETA: { marca: "Ej: Vairo, Trek", modelo: "Ej: XR 3.5, Marlin 5" },
  RELOJ: { marca: "Ej: Casio, Citizen", modelo: "Ej: G-Shock, Eco-Drive" },
  JOYA: { marca: "Marca, si tiene", modelo: "Ej: Anillo de oro, Cadena de plata" },
}

/** Tipo que representa a cada rubro mientras no se eligió uno. */
const TIPO_POR_RUBRO: Record<string, string> = {
  electronica: "CELULAR",
  electrodomesticos: "HELADERA",
  automotor: "AUTO",
  "motos-bicicletas": "MOTO",
  relojeria: "RELOJ",
}

export function ejemplosEquipo(tipo: string | null | undefined, rubro: string | null | undefined): EjemplosEquipo {
  return POR_TIPO[tipo ?? ""] ?? POR_TIPO[TIPO_POR_RUBRO[rubro ?? ""] ?? ""] ?? NEUTRO
}
