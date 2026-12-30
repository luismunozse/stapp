/**
 * La física del saludo de Año Nuevo: bengalas que escriben el 2027, cohetes,
 * explosiones con roce y gravedad, brasas, humo y la luz que tiran sobre la
 * escena. No dibuja nada: de eso se ocupa lib/fuegos-webgl.ts. Las medidas van
 * en píxeles CSS (y hacia abajo) y el azar es sembrado: el show es siempre igual.
 */

export const MAXIMO_CHISPAS = 7000
export const MAXIMO_LUCES = 6
export const MAXIMO_HUMO = 10
/** Datos por chispa al volcarla: dónde estaba, dónde está, color y punta. */
export const DATOS_POR_CHISPA = 8

/** Se apaga el 2026, se escribe el 2027 y a la medianoche salen los fuegos. */
export const APAGA_VIEJO = 0.8
export const ESCRIBE_DESDE = 1.15
export const MEDIANOCHE = 2.9

export type Punto = { x: number; y: number }
type RGB = readonly [number, number, number]
type Tipo = "sauce" | "peonia" | "crisantemo" | "palma" | "doble" | "titilante"

// Luz lineal, no color de pantalla: puede pasar de 1.
const BLANCO: RGB = [1, 0.86, 0.66]
const ORO: RGB = [1, 0.52, 0.14]
const AMBAR: RGB = [1, 0.34, 0.05]
const PLATA: RGB = [0.8, 0.88, 1]
const ROJO: RGB = [1, 0.07, 0.05]
const AZUL: RGB = [0.1, 0.24, 1]
const VERDE: RGB = [0.1, 1, 0.24]
const VIOLETA: RGB = [0.62, 0.12, 1]
const TURQUESA: RGB = [0.06, 0.8, 0.75]

// [segundo en que explota, x e y como fracción del cielo, tipo, color, color final, tamaño]
const SHOW: [number, number, number, Tipo, RGB, RGB, number][] = [
  [2.9, 0.15, 0.5, "sauce", BLANCO, ORO, 1.15],
  [3.0, 0.8, 0.47, "sauce", BLANCO, ORO, 1.15],
  [3.7, 0.52, 0.66, "crisantemo", ORO, ROJO, 1],
  [4.25, 0.16, 0.66, "peonia", AZUL, PLATA, 0.8],
  [4.6, 0.8, 0.7, "doble", VERDE, VIOLETA, 0.9],
  [5.3, 0.36, 0.5, "palma", BLANCO, ORO, 1.1],
  [5.9, 0.7, 0.5, "titilante", PLATA, PLATA, 0.95],
  [6.4, 0.14, 0.36, "crisantemo", ORO, TURQUESA, 0.9],
  [6.9, 0.52, 0.7, "peonia", ROJO, ORO, 0.85],
  [7.9, 0.2, 0.52, "sauce", BLANCO, ORO, 1.25],
  [8.0, 0.77, 0.5, "sauce", BLANCO, ORO, 1.25],
  [8.15, 0.49, 0.62, "doble", ORO, ROJO, 1.2],
]
const SUBIDA = 0.95
/** Lo que tardan en borrarse las últimas estelas, ya sin chispas. */
const ENFRIADO = 1.5

interface Cohete { x0: number; x: number; y: number; destino: number; edad: number; tipo: Tipo; color: RGB; final: RGB; tamano: number }
export interface Luz { x: number; y: number; color: RGB; fuerza: number }
export interface Humo { x: number; y: number; radio: number; edad: number; semilla: number }

export function azarSembrado(semilla: number) {
  let a = semilla
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const TITILA = 1
const DEJA_BRASAS = 2
/** Sale de una explosión: tiene punta encendida. Las brasas y el polvo, casi no. */
const ESTRELLA = 4
const COLUMNAS = ["x", "y", "px", "py", "vx", "vy", "vz", "edad", "dura", "roce", "peso", "brillo", "r", "g", "b", "r2", "g2", "b2", "rasgos"] as const
type Columna = (typeof COLUMNAS)[number]

export class FuegosArtificiales {
  cantidad = 0
  tiempo = 0
  luces: Luz[] = []
  humo: Humo[] = []
  // Miles de chispas: en columnas de números, para no crear objetos en cada cuadro.
  private c = Object.fromEntries(COLUMNAS.map((n) => [n, new Float32Array(MAXIMO_CHISPAS)])) as Record<Columna, Float32Array>
  private cohetes: Cohete[] = []
  private siguiente = 0
  private toques = 0
  private apagado = 0
  private azar = azarSembrado(2027)
  private viejo: Punto[] = []
  private nuevo: Punto[][] = []

  /** `horizonte`: la orilla del río, medida desde arriba. */
  constructor(private medidas: { ancho: number; horizonte: number }) {}

  medir(medidas: { ancho: number; horizonte: number }) {
    this.medidas = medidas
  }

  /** Los trazos por los que se deshace el 2026 y pasan las bengalas del 2027. */
  conNumeros(viejo: Punto[][], nuevo: Punto[][]) {
    this.viejo = viejo.flat()
    this.nuevo = nuevo
  }

  get terminado() {
    return this.apagado > ENFRIADO
  }

  /** Cuánto queda encendido del 2026, de 1 a 0. */
  get brilloViejo() {
    return 1 - tramo(this.tiempo, APAGA_VIEJO, APAGA_VIEJO + 0.55)
  }

  /** Hasta dónde llegaron las bengalas en cada número, de 0 a 1. */
  get escrito() {
    return tramo(this.tiempo, ESCRIBE_DESDE, MEDIANOCHE - 0.1)
  }

  /** Medida base de todo: el cielo del celular es bajo y ancho. */
  private get escala() {
    return Math.min(this.medidas.ancho / 440, this.medidas.horizonte / 330)
  }

  /** Uno más, a pedido: explota justo en ese punto. */
  lanzar(x: number, y: number) {
    if (this.cohetes.length >= 6) return
    this.apagado = 0
    const opciones: [Tipo, RGB, RGB][] = [
      ["crisantemo", ORO, AZUL], ["peonia", ROJO, ORO], ["sauce", BLANCO, ORO], ["doble", VIOLETA, VERDE], ["palma", BLANCO, ORO], ["titilante", PLATA, PLATA],
    ]
    const [tipo, color, final] = opciones[this.toques++ % opciones.length]
    this.subir(x, y, tipo, color, final, 0.95)
  }

  avanzar(segundos: number) {
    // Con la pestaña escondida no hay cuadros: al volver sigue donde estaba.
    const dt = Math.min(segundos, 0.1)
    this.tiempo += dt
    const { ancho, horizonte } = this.medidas
    const e = this.escala
    const azar = this.azar

    while (this.siguiente < SHOW.length && this.tiempo >= SHOW[this.siguiente][0] - SUBIDA) {
      const [, x, y, tipo, color, final, tamano] = SHOW[this.siguiente++]
      this.subir(x * ancho, y * horizonte * 0.86, tipo, color, final, tamano)
    }

    // El 2026 se cae en brasas.
    if (this.viejo.length && this.tiempo > APAGA_VIEJO && this.tiempo < APAGA_VIEJO + 0.5) {
      for (let i = this.cuantas(420, dt); i > 0; i--) {
        const p = this.viejo[Math.floor(azar() * this.viejo.length)]
        this.agregar(p.x, p.y, (azar() - 0.5) * 30 * e, (azar() - 0.7) * 30 * e, 0, 0.5 + azar() * 0.9, 0.05, 90 * e, 0.5, ORO, AMBAR, TITILA)
      }
    }

    // Cuatro bengalas escriben a la vez, una por número.
    const punta = this.escrito
    if (punta > 0 && punta < 1) {
      for (const trazo of this.nuevo) {
        const lugar = punta * (trazo.length - 1)
        const a = trazo[Math.floor(lugar)]
        const b = trazo[Math.min(trazo.length - 1, Math.floor(lugar) + 1)]
        const x = a.x + (b.x - a.x) * (lugar % 1)
        const y = a.y + (b.y - a.y) * (lugar % 1)
        for (let i = this.cuantas(620, dt); i > 0; i--) {
          const angulo = azar() * Math.PI * 2
          const v = (50 + azar() ** 2 * 260) * e
          this.agregar(x, y, Math.cos(angulo) * v, Math.sin(angulo) * v, 0, 0.08 + azar() ** 2 * 0.42, 0.03 / e, 130 * e, 1.1, BLANCO, ORO, 0)
        }
      }
    }

    this.cohetes = this.cohetes.filter((c) => {
      c.edad += dt
      const p = Math.min(c.edad / SUBIDA, 1)
      c.y = horizonte + (c.destino - horizonte) * (1 - (1 - p) ** 1.9)
      const x = c.x0 + (c.x - c.x0) * p + Math.sin(c.edad * 21) * 0.7 * e
      if (p < 1) {
        const fuerza = 1 - p * 0.75
        for (let i = this.cuantas(260 * fuerza + 30, dt); i > 0; i--) {
          this.agregar(x, c.y + azar() * 5 * e, (azar() - 0.5) * 18 * e, (20 + azar() * 50) * e, 0, 0.12 + azar() * 0.45, 0.02, 50 * e, 0.55 * fuerza + 0.1, BLANCO, AMBAR, 0)
        }
        return true
      }
      this.explotar(c, e)
      return false
    })

    this.mover(dt, e)
    for (const l of this.luces) l.fuerza *= Math.exp(-dt * 2.1)
    this.luces = this.luces.filter((l) => l.fuerza > 0.012)
    for (const h of this.humo) {
      h.edad += dt
      h.x += 7 * e * dt
      h.radio += (26 * e * dt) / (1 + h.edad)
    }
    this.humo = this.humo.filter((h) => h.edad < 4)
    const activo = this.siguiente < SHOW.length || this.cohetes.length || this.cantidad || this.luces.length || this.humo.length
    this.apagado = activo ? 0 : this.apagado + dt
  }

  /** Emisión pareja aunque cambien los cuadros por segundo; en el celular, menos. */
  private cuantas(porSegundo: number, dt: number) {
    const n = porSegundo * dt * (this.medidas.ancho < 380 ? 0.6 : 1)
    return Math.floor(n) + (this.azar() < n % 1 ? 1 : 0)
  }

  private mover(dt: number, e: number) {
    const { x, y, px, py, vx, vy, vz, edad, dura, roce, peso, rasgos } = this.c
    const azar = this.azar
    for (let i = 0; i < this.cantidad; i++) {
      edad[i] += dt
      if (edad[i] >= dura[i]) {
        const ultimo = --this.cantidad
        for (const n of COLUMNAS) this.c[n][i] = this.c[n][ultimo]
        i--
        continue
      }
      px[i] = x[i]
      py[i] = y[i]
      // El roce crece con la velocidad: salen disparadas y enseguida flotan.
      const v = Math.hypot(vx[i], vy[i], vz[i])
      const freno = 1 / (1 + roce[i] * v * dt)
      vx[i] = vx[i] * freno + 3 * e * dt
      vy[i] = vy[i] * freno + peso[i] * dt
      vz[i] *= freno
      x[i] += vx[i] * dt
      y[i] += vy[i] * dt
      if (rasgos[i] & DEJA_BRASAS && edad[i] > 0.25 && azar() < dt * 7) {
        this.agregar(x[i], y[i], vx[i] * 0.1, vy[i] * 0.1, 0, 0.3 + azar() * 0.7, 0.02, 14 * e, 0.42, ORO, AMBAR, TITILA)
      }
    }
  }

  private subir(x: number, y: number, tipo: Tipo, color: RGB, final: RGB, tamano: number) {
    this.cohetes.push({ x0: x + (this.azar() - 0.5) * 34 * this.escala, x, y: this.medidas.horizonte, destino: y, edad: 0, tipo, color, final, tamano })
  }

  private agregar(x: number, y: number, vx: number, vy: number, vz: number, dura: number, roce: number, peso: number, brillo: number, a: RGB, b: RGB, rasgos: number) {
    if (this.cantidad >= MAXIMO_CHISPAS) return
    const i = this.cantidad++
    const c = this.c
    c.x[i] = c.px[i] = x
    c.y[i] = c.py[i] = y
    c.vx[i] = vx
    c.vy[i] = vy
    c.vz[i] = vz
    c.edad[i] = 0
    c.dura[i] = dura
    c.roce[i] = roce
    c.peso[i] = peso
    c.brillo[i] = brillo
    c.r[i] = a[0]
    c.g[i] = a[1]
    c.b[i] = a[2]
    c.r2[i] = b[0]
    c.g2[i] = b[1]
    c.b2[i] = b[2]
    c.rasgos[i] = rasgos
  }

  private explotar({ x, y, tipo, color, final, tamano }: Cohete, e: number) {
    const azar = this.azar
    const t = e * tamano * 0.72
    const roce = 0.022 / t
    const peso = 62 * e
    const pocas = this.medidas.ancho < 380 ? 0.65 : 1
    // Sale en todas las direcciones de una esfera, vista de frente.
    const esfera = (cantidad: number, fuerza: number, parejo: number, disparo: (vx: number, vy: number, vz: number) => void) => {
      for (let i = 0; i < cantidad * pocas; i++) {
        const vz = azar() * 2 - 1
        const angulo = azar() * Math.PI * 2
        const v = 900 * t * fuerza * (parejo + azar() * (1 - parejo))
        const plano = Math.sqrt(1 - vz * vz) * v
        disparo(Math.cos(angulo) * plano, Math.sin(angulo) * plano, vz * v)
      }
    }
    if (tipo === "sauce") {
      esfera(260, 1, 0.62, (vx, vy, vz) => this.agregar(x, y, vx, vy, vz, 1.9 + azar() * 1.1, roce, peso * 1.15, 1, color, final, ESTRELLA | DEJA_BRASAS))
    } else if (tipo === "peonia") {
      esfera(260, 0.95, 0.86, (vx, vy, vz) => this.agregar(x, y, vx, vy, vz, 1.1 + azar() * 0.5, roce, peso * 0.7, 1.25, color, final, ESTRELLA))
    } else if (tipo === "crisantemo") {
      esfera(240, 1, 0.8, (vx, vy, vz) => this.agregar(x, y, vx, vy, vz, 1.4 + azar() * 0.6, roce, peso * 0.8, 1.15, color, final, ESTRELLA | TITILA))
    } else if (tipo === "doble") {
      esfera(200, 1, 0.9, (vx, vy, vz) => this.agregar(x, y, vx, vy, vz, 1.3 + azar() * 0.4, roce, peso * 0.7, 1.2, color, color, ESTRELLA))
      esfera(120, 0.3, 0.8, (vx, vy, vz) => this.agregar(x, y, vx, vy, vz, 1.2 + azar() * 0.4, roce * 1.3, peso * 0.7, 1.2, final, final, ESTRELLA))
    } else if (tipo === "titilante") {
      esfera(260, 0.9, 0.7, (vx, vy, vz) => this.agregar(x, y, vx, vy, vz, 1.5 + azar() * 0.9, roce, peso * 0.6, 0.85, color, final, ESTRELLA | TITILA))
    } else {
      // Palmera: pocos brazos gruesos, cada uno un racimo.
      const brazos = 13
      for (let k = 0; k < brazos; k++) {
        const angulo = (k / brazos) * Math.PI * 2 + azar() * 0.3
        const largo = 0.75 + azar() * 0.3
        for (let i = 0; i < 20 * pocas; i++) {
          const v = 900 * t * largo * (0.72 + azar() * 0.28)
          const a = angulo + (azar() - 0.5) * 0.09
          this.agregar(x, y, Math.cos(a) * v, Math.sin(a) * v, (azar() - 0.5) * v * 0.2, 1.5 + azar() * 0.9, roce, peso * 1.1, 1, color, final, ESTRELLA | DEJA_BRASAS)
        }
      }
    }
    const mezcla = [0, 1, 2].map((i) => (color[i] + final[i]) / 2) as unknown as RGB
    this.luces.push({ x, y, color: mezcla, fuerza: tamano })
    if (this.luces.length > MAXIMO_LUCES) this.luces.shift()
    this.humo.push({ x, y, radio: 46 * t, edad: 0, semilla: azar() * 50 })
    if (this.humo.length > MAXIMO_HUMO) this.humo.shift()
  }

  /**
   * Escribe cada chispa: de dónde venía, dónde está, su color y cuánto se le ve
   * la punta. Devuelve cuántas hay.
   */
  volcar(salida: Float32Array): number {
    const { x, y, px, py, edad, dura, brillo, r, g, b, r2, g2, b2, rasgos } = this.c
    const azar = this.azar
    for (let i = 0, k = 0; i < this.cantidad; i++) {
      const p = edad[i] / dura[i]
      // Prenden en un instante, cambian de color a mitad de camino y se consumen.
      const cambio = tramo(p, 0.3, 0.55)
      let luz = brillo[i] * Math.pow(1 - p, 0.65) * (0.7 + azar() * 0.6)
      if (rasgos[i] & ESTRELLA) luz *= 0.12 + 0.88 * tramo(edad[i], 0, 0.32)
      if (rasgos[i] & TITILA && p > 0.42) luz *= azar() < 0.32 ? 2.4 : 0.12
      salida[k++] = px[i]
      salida[k++] = py[i]
      salida[k++] = x[i]
      salida[k++] = y[i]
      salida[k++] = (r[i] + (r2[i] - r[i]) * cambio) * luz
      salida[k++] = (g[i] + (g2[i] - g[i]) * cambio) * luz
      salida[k++] = (b[i] + (b2[i] - b[i]) * cambio) * luz
      salida[k++] = rasgos[i] & ESTRELLA ? 1 : 0.3
    }
    return this.cantidad
  }
}

function tramo(v: number, desde: number, hasta: number) {
  const p = Math.min(1, Math.max(0, (v - desde) / (hasta - desde)))
  return p * p * (3 - 2 * p)
}
