/**
 * Ejemplos de productos, repuestos y trabajos para los formularios, según el
 * rubro del negocio. Sin rubro conocido van textos que sirven para cualquiera.
 * Es solo ayuda visual: nunca se guarda.
 */
export interface EjemplosTextos {
  producto: string
  repuesto: string
  /** Algo que se compra a un proveedor. */
  compra: string
  trabajo: string
  plantilla: string
  avance: string
  accesorios: string
  /** Trabajo cuyo precio cambia según el modelo. */
  trabajoPorModelo: string
  /** Tres modelos, para la lista de precios por modelo. */
  modelos: [string, string, string]
  /** Nombre común de un producto con variantes. */
  productoBase: string
  /** Códigos de tipo, en mayúsculas. */
  tipos: string
}

const NEUTRO: EjemplosTextos = {
  producto: "Nombre del producto",
  repuesto: "Nombre del repuesto",
  compra: "Buscar o escribir el producto",
  trabajo: "Trabajo realizado",
  plantilla: "Ej: Service completo",
  avance: "Ej: Se cambió la pieza, queda en prueba 24 hs",
  accesorios: "Ej: Cargador, cable, manual",
  trabajoPorModelo: "el mismo arreglo en cada modelo",
  modelos: ["Modelo A", "Modelo B", "Modelo C"],
  productoBase: "Nombre común de las variantes",
  tipos: "Código del tipo",
}

const POR_RUBRO: Record<string, EjemplosTextos> = {
  electronica: {
    producto: "Ej: Batería iPhone 12",
    repuesto: "Ej: Flex de carga iPhone 12",
    compra: "Buscar o escribir. Ej: Pantalla Samsung A55",
    trabajo: "Cambio de pantalla",
    plantilla: "Ej: Cambio de pantalla iPhone",
    avance: "Ej: Se cambió el módulo de pantalla, queda en prueba 24 hs",
    accesorios: "Ej: Cargador, funda, chip",
    trabajoPorModelo: "el cambio de pantalla de cada modelo",
    modelos: ["iPhone 11", "iPhone 12", "Samsung A54"],
    productoBase: "Ej: Funda iPhone 13",
    tipos: "CELULAR, TABLET...",
  },
  electrodomesticos: {
    producto: "Ej: Termostato de heladera",
    repuesto: "Ej: Bomba de desagote",
    compra: "Buscar o escribir. Ej: Correa de lavarropas",
    trabajo: "Cambio de compresor",
    plantilla: "Ej: Limpieza de aire acondicionado",
    avance: "Ej: Se cambió la bomba, queda en prueba 24 hs",
    accesorios: "Ej: Control remoto, manguera, estantes",
    trabajoPorModelo: "la instalación de cada aire acondicionado",
    modelos: ["Split 2300 frigorías", "Split 3000 frigorías", "Split 4500 frigorías"],
    productoBase: "Ej: Burlete de heladera",
    tipos: "HELADERA, LAVARROPAS...",
  },
  automotor: {
    producto: "Ej: Filtro de aceite Fiesta",
    repuesto: "Ej: Pastillas de freno Fiesta",
    compra: "Buscar o escribir. Ej: Filtro de aire Gol Trend",
    trabajo: "Cambio de aceite y filtros",
    plantilla: "Ej: Service completo",
    avance: "Ej: Se cambiaron las pastillas, falta probar en ruta",
    accesorios: "Ej: Llave, rueda de auxilio, cédula",
    trabajoPorModelo: "el cambio de embrague de cada modelo",
    modelos: ["Fiesta", "Gol Trend", "Hilux"],
    productoBase: "Ej: Aceite 10W40",
    tipos: "AUTO, CAMIONETA...",
  },
  "motos-bicicletas": {
    producto: "Ej: Cámara 29",
    repuesto: "Ej: Kit de transmisión Wave 110",
    compra: "Buscar o escribir. Ej: Cubierta 2.75-18",
    trabajo: "Service general",
    plantilla: "Ej: Service general de moto",
    avance: "Ej: Se cambió la cadena, falta regular los frenos",
    accesorios: "Ej: Llave, casco, inflador",
    trabajoPorModelo: "el kit de transmisión de cada moto",
    modelos: ["Wave 110", "YBR 125", "FZ 25"],
    productoBase: "Ej: Casco integral",
    tipos: "MOTO, BICICLETA...",
  },
  relojeria: {
    producto: "Ej: Malla de cuero 20 mm",
    repuesto: "Ej: Pila SR626",
    compra: "Buscar o escribir. Ej: Cristal mineral 30 mm",
    trabajo: "Cambio de pila",
    plantilla: "Ej: Service de reloj automático",
    avance: "Ej: Se cambió el cristal, queda en prueba 24 hs",
    accesorios: "Ej: Estuche, eslabones, certificado",
    trabajoPorModelo: "el service de cada tipo de reloj",
    modelos: ["Reloj a pila", "Reloj automático", "Cronógrafo"],
    productoBase: "Ej: Malla de cuero",
    tipos: "RELOJ, JOYA...",
  },
}

export function ejemplosTextos(rubro: string | null | undefined): EjemplosTextos {
  return POR_RUBRO[rubro ?? ""] ?? NEUTRO
}
