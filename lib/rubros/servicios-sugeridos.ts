import { DEFAULT_RUBRO_ID } from "./index"

/**
 * Servicios sugeridos por rubro, para que un taller nuevo arme su catálogo con
 * unos clics en lugar de cargarlo desde cero. No llevan precio: cambia mucho
 * entre países y talleres, así que lo completa el usuario antes de crearlos.
 *
 * Puro (sin supabase): lo usa la API, y los tests lo importan directo.
 */
export interface ServicioSugerido {
  nombre: string
  categoria: string
  duracionEstimadaMin: number | null
}

const s = (nombre: string, categoria: string, duracionEstimadaMin: number | null): ServicioSugerido => ({
  nombre,
  categoria,
  duracionEstimadaMin,
})

const SUGERIDOS: Record<string, ServicioSugerido[]> = {
  electronica: [
    s("Diagnóstico", "Diagnóstico", 30),
    s("Cambio de pantalla", "Celulares", 60),
    s("Cambio de batería", "Celulares", 30),
    s("Cambio de pin de carga", "Celulares", 45),
    s("Microsoldadura de placa", "Celulares", 180),
    s("Limpieza interna y cambio de pasta térmica", "Computadoras", 60),
    s("Instalación de SSD o ampliación de RAM", "Computadoras", 45),
    s("Formateo e instalación del sistema operativo", "Software", 120),
    s("Eliminación de virus", "Software", 60),
    s("Recuperación de datos", "Software", 120),
  ],
  electrodomesticos: [
    s("Visita técnica a domicilio", "Visitas", 60),
    s("Diagnóstico", "Diagnóstico", 30),
    s("Carga de gas refrigerante", "Refrigeración", 90),
    s("Instalación de aire acondicionado split", "Refrigeración", 240),
    s("Limpieza de aire acondicionado", "Refrigeración", 90),
    s("Cambio de compresor", "Refrigeración", 180),
    s("Reparación de lavarropas", "Lavado", 120),
    s("Cambio de resistencia", "Calefacción", 60),
    s("Reparación de microondas", "Cocina", 60),
  ],
  automotor: [
    s("Cambio de aceite y filtros", "Mantenimiento", 45),
    s("Service completo", "Mantenimiento", 180),
    s("Escaneo computarizado", "Diagnóstico", 30),
    s("Alineación y balanceo", "Tren delantero", 60),
    s("Cambio de pastillas de freno", "Frenos", 60),
    s("Cambio de discos de freno", "Frenos", 120),
    s("Cambio de correa de distribución", "Motor", 240),
    s("Cambio de embrague", "Transmisión", 300),
    s("Carga de aire acondicionado", "Climatización", 60),
    s("Cambio de batería", "Eléctrico", 20),
  ],
  "motos-bicicletas": [
    s("Service general de moto", "Motos", 120),
    s("Cambio de aceite de moto", "Motos", 30),
    s("Cambio de kit de transmisión", "Motos", 60),
    s("Limpieza y regulación de carburador", "Motos", 60),
    s("Service general de bicicleta", "Bicicletas", 60),
    s("Centrado de ruedas", "Bicicletas", 30),
    s("Regulación de cambios", "Bicicletas", 20),
    s("Purgado de frenos hidráulicos", "Frenos", 45),
    s("Cambio de cámara o cubierta", "General", 15),
  ],
  relojeria: [
    s("Cambio de pila", "Relojes", 10),
    s("Service completo de máquina", "Relojes", null),
    s("Cambio de cristal", "Relojes", 30),
    s("Cambio de malla", "Relojes", 15),
    s("Ajuste de malla", "Relojes", 10),
    s("Prueba de hermeticidad", "Relojes", 20),
    s("Pulido", "Relojes", 60),
    s("Soldadura de cadena", "Joyería", 30),
    s("Agrandar o achicar anillo", "Joyería", 60),
    s("Limpieza ultrasónica", "Joyería", 20),
  ],
  generico: [
    s("Diagnóstico", "Diagnóstico", 30),
    s("Mano de obra por hora", "Mano de obra", 60),
    s("Visita a domicilio", "Visitas", 60),
    s("Revisión general", "Mantenimiento", 60),
    s("Limpieza y mantenimiento", "Mantenimiento", 60),
    s("Instalación", "Instalaciones", 90),
  ],
}

/** Sugeridos del rubro; un rubro desconocido o vacío usa los genéricos. */
export function serviciosSugeridos(rubroId: string | null | undefined): ServicioSugerido[] {
  return (rubroId && SUGERIDOS[rubroId]) || SUGERIDOS[DEFAULT_RUBRO_ID]
}

/** Rubros con sugeridos propios (para el test que exige uno por cada pack). */
export const RUBROS_CON_SUGERIDOS = Object.keys(SUGERIDOS)
