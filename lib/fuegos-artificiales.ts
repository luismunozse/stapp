/**
 * Fuegos artificiales para un canvas: cohetes, explosiones con gravedad y roce,
 * estelas y brasas que titilan. Sin librerías. Las medidas van en píxeles CSS y
 * el azar es sembrado, así que el show es siempre el mismo.
 */

export const MAXIMO_CHISPAS = 1200
/** Segundo en que el 2027 queda formado y salen los primeros. */
export const MEDIANOCHE = 2

type Tipo = "sauce" | "peonia" | "anillo" | "crisantemo"
type Color = readonly [number, number, number]

const ORO: Color = [255, 196, 92]
const CHAMPAN: Color = [255, 236, 200]
const AZUL: Color = [96, 165, 250]
const ROSA: Color = [255, 122, 150]
const TURQUESA: Color = [94, 234, 212]
const PALETA = [ORO, AZUL, ROSA, TURQUESA, CHAMPAN]

export interface Chispa {
  x: number
  y: number
  vx: number
  vy: number
  edad: number
  dura: number
  color: Color
  grosor: number
  roce: number
  peso: number
  /** Cuánto de su velocidad se ve como estela, en segundos. */
  estela: number
  titila: boolean
  brasas?: boolean
}

interface Cohete {
  /** Altura en la que explota. */
  destino: number
  x: number
  y: number
  edad: number
  tipo: Tipo
  color: Color
  tamano: number
}

const SUBIDA = 0.75

// [segundo en que explota, x e y como fracción del cielo, tipo, color, tamaño]
const SHOW: [number, number, number, Tipo, Color, number][] = [
  [2.0, 0.17, 0.42, "sauce", ORO, 1.15],
  [2.05, 0.83, 0.42, "sauce", ORO, 1.15],
  [2.7, 0.34, 0.68, "peonia", AZUL, 0.95],
  [3.1, 0.72, 0.62, "crisantemo", ROSA, 1],
  [3.6, 0.13, 0.24, "peonia", TURQUESA, 0.7],
  [3.9, 0.53, 0.7, "anillo", CHAMPAN, 0.95],
  [4.4, 0.88, 0.26, "peonia", AZUL, 0.75],
  [4.9, 0.27, 0.5, "crisantemo", ORO, 1.05],
  [5.5, 0.68, 0.64, "anillo", TURQUESA, 0.95],
  [6.3, 0.2, 0.46, "sauce", ORO, 1.2],
  [6.4, 0.8, 0.46, "sauce", CHAMPAN, 1.2],
  [6.55, 0.5, 0.62, "peonia", ROSA, 1.15],
]

function azarSembrado(semilla: number) {
  let a = semilla
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export class FuegosArtificiales {
  chispas: Chispa[] = []
  tiempo = 0
  /** Cuánto ilumina el cielo en este instante, de 0 a 1. */
  luz = 0
  private cohetes: Cohete[] = []
  private fogonazos: { x: number; y: number; radio: number; edad: number }[] = []
  private siguiente = 0
  private toques = 0
  private azar = azarSembrado(2027)

  /** `horizonte`: hasta dónde llega el cielo, medido desde arriba. */
  constructor(private medidas: { ancho: number; alto: number; horizonte: number }) {}

  medir(medidas: { ancho: number; alto: number; horizonte: number }) {
    this.medidas = medidas
  }

  get terminado() {
    return this.siguiente >= SHOW.length && this.cohetes.length === 0 && this.chispas.length === 0 && this.luz === 0
  }

  /** Uno más, a pedido: explota justo en ese punto. */
  lanzar(x: number, y: number) {
    if (this.cohetes.length >= 8) return
    const n = this.toques++
    const tipos: Tipo[] = ["peonia", "crisantemo", "anillo", "sauce"]
    this.subir(x, y, tipos[n % tipos.length], PALETA[n % PALETA.length], 0.95)
  }

  avanzar(segundos: number) {
    // Con la pestaña escondida no hay cuadros: al volver sigue donde estaba.
    const dt = Math.min(segundos, 0.1)
    this.tiempo += dt
    const { ancho, horizonte } = this.medidas

    while (this.siguiente < SHOW.length && this.tiempo >= SHOW[this.siguiente][0] - SUBIDA) {
      const [, x, y, tipo, color, tamano] = SHOW[this.siguiente++]
      this.subir(x * ancho, y * horizonte, tipo, color, tamano)
    }

    this.cohetes = this.cohetes.filter((c) => {
      c.edad += dt
      const p = Math.min(c.edad / SUBIDA, 1)
      const frenado = 1 - (1 - p) ** 2.2
      c.y = horizonte + (c.destino - horizonte) * frenado
      if (p < 1) {
        for (let i = 0; i < 3; i++) {
          this.agregar({
            x: c.x + (this.azar() - 0.5) * 1.6, y: c.y + this.azar() * 7, vx: (this.azar() - 0.5) * 16, vy: 20 + this.azar() * 30,
            edad: 0, dura: 0.15 + this.azar() * 0.4, color: ORO, grosor: 0.7, roce: 1, peso: 30, estela: 0.03, titila: false,
          })
        }
        return true
      }
      this.explotar(c)
      return false
    })

    const brasas: Chispa[] = []
    this.chispas = this.chispas.filter((c) => {
      c.edad += dt
      if (c.edad >= c.dura) return false
      const freno = Math.exp(-c.roce * dt)
      c.vx *= freno
      c.vy = c.vy * freno + c.peso * dt
      c.x += c.vx * dt
      c.y += c.vy * dt
      // El sauce va soltando brasas que quedan flotando.
      if (c.brasas && this.azar() < dt * 5) {
        brasas.push({
          ...c, vx: c.vx * 0.12, vy: c.vy * 0.12, edad: 0.2, dura: 0.5 + this.azar() * 0.6,
          grosor: 0.8, peso: 14, estela: 0, titila: true, brasas: false,
        })
      }
      return true
    })
    brasas.forEach((b) => this.agregar(b))
    this.fogonazos = this.fogonazos.filter((f) => (f.edad += dt) < 0.28)
    this.luz *= Math.exp(-3.5 * dt)
    if (this.luz < 0.01) this.luz = 0
  }

  private subir(x: number, y: number, tipo: Tipo, color: Color, tamano: number) {
    this.cohetes.push({ destino: y, x, y: this.medidas.horizonte, edad: 0, tipo, color, tamano })
  }

  private agregar(chispa: Chispa) {
    if (this.chispas.length < MAXIMO_CHISPAS) this.chispas.push(chispa)
  }

  private explotar({ x, y, tipo, color, tamano }: Cohete) {
    const { ancho, horizonte } = this.medidas
    const radio = Math.min(ancho * 0.24, horizonte * 0.42) * tamano
    // En el celular el cielo es más chico y alcanza con menos.
    const cantidad = Math.round((tipo === "anillo" ? 64 : tipo === "sauce" ? 90 : 130) * (ancho < 380 ? 0.7 : 1))
    const roce = tipo === "sauce" ? 1.5 : 2.4
    this.luz = Math.min(1, this.luz + 0.55 * tamano)
    this.fogonazos.push({ x, y, radio, edad: 0 })

    for (let i = 0; i < cantidad; i++) {
      const angulo = (i / cantidad) * Math.PI * 2 + this.azar() * 0.25
      // En la esfera hay más chispas que se ven cerca del borde que en el centro.
      const alcance = tipo === "anillo" ? 0.94 + this.azar() * 0.06 : Math.sqrt(1 - this.azar() ** 2 * 0.96) * (0.82 + this.azar() * 0.18)
      const velocidad = radio * roce * alcance
      const sauce = tipo === "sauce"
      this.agregar({
        x, y,
        vx: Math.cos(angulo) * velocidad,
        vy: Math.sin(angulo) * velocidad,
        edad: 0,
        dura: (sauce ? 1.7 : 1.05) + this.azar() * (sauce ? 0.7 : 0.45),
        color: tipo === "crisantemo" && i % 3 === 0 ? CHAMPAN : color,
        grosor: sauce ? 1.1 : 1.4,
        roce,
        peso: (sauce ? 0.5 : 0.28) * radio,
        estela: sauce ? 0.24 : tipo === "crisantemo" ? 0.16 : 0.1,
        titila: sauce || tipo === "crisantemo",
        brasas: sauce,
      })
    }
    if (tipo === "peonia" || tipo === "anillo") {
      // Segunda explosión adentro de la primera.
      const adentro = Math.round(cantidad * (tipo === "anillo" ? 0.8 : 0.25))
      for (let i = 0; i < adentro; i++) {
        const angulo = this.azar() * Math.PI * 2
        const velocidad = radio * 2.4 * Math.sqrt(this.azar()) * 0.5
        this.agregar({
          x, y, vx: Math.cos(angulo) * velocidad, vy: Math.sin(angulo) * velocidad, edad: 0,
          dura: 0.7 + this.azar() * 0.4, color: tipo === "anillo" ? ORO : CHAMPAN, grosor: 1.1, roce: 2.4, peso: 0.2 * radio, estela: 0.05, titila: true,
        })
      }
    }
  }

  /**
   * El reflejo en el río: cada chispa deja un destello acostado, corrido por el
   * agua. Copiar el cielo dado vuelta queda parecido, pero traba el celular.
   */
  reflejar(ctx: CanvasRenderingContext2D, hondo: number) {
    const { ancho, horizonte } = this.medidas
    ctx.globalCompositeOperation = "lighter"
    const grosor = Math.max(0.8, hondo / 38)
    for (let i = 0; i < this.chispas.length; i += 2) {
      const c = this.chispas[i]
      const altura = (horizonte - c.y) / horizonte
      if (altura <= 0) continue
      const y = horizonte + altura * hondo * 1.15
      if (y > horizonte + hondo) continue
      const largo = ancho * 0.014 * (0.6 + altura)
      ctx.globalAlpha = 0.55 * (1 - c.edad / c.dura)
      ctx.fillStyle = tinta(c.color)
      ctx.fillRect(c.x - largo / 2 + Math.sin(this.tiempo * 3 + y * 0.9) * 2.5, y, largo, grosor)
    }
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = "source-over"
  }

  dibujar(ctx: CanvasRenderingContext2D) {
    ctx.globalCompositeOperation = "lighter"
    ctx.lineCap = "round"
    for (const c of this.cohetes) {
      halo(ctx, c.x, c.y, 7, CHAMPAN, 0.9)
    }
    for (const f of this.fogonazos) {
      const p = f.edad / 0.28
      halo(ctx, f.x, f.y, f.radio * (0.5 + p * 0.7), CHAMPAN, 0.8 * (1 - p) ** 2)
    }
    for (const c of this.chispas) {
      const p = c.edad / c.dura
      let brillo = p < 0.55 ? 1 : 1 - (p - 0.55) / 0.45
      // Recién salidas están encimadas: a pleno harían una pelota blanca.
      if (c.edad < 0.18) brillo *= 0.12 + 0.88 * (c.edad / 0.18) ** 2
      if (c.titila && p > 0.45) brillo *= Math.sin(c.edad * 45 + c.x) > -0.1 ? 1 : 0.15
      if (brillo <= 0.02) continue
      if (c.estela > 0) {
        ctx.globalAlpha = brillo * 0.45
        // Nace casi blanca y toma su color al enfriarse.
        ctx.strokeStyle = p < 0.15 ? "#fff6e0" : tinta(c.color)
        ctx.lineWidth = c.grosor
        ctx.beginPath()
        ctx.moveTo(c.x - c.vx * c.estela, c.y - c.vy * c.estela)
        ctx.lineTo(c.x, c.y)
        ctx.stroke()
      }
      halo(ctx, c.x, c.y, c.grosor * 3.4, c.color, brillo)
    }
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = "source-over"
  }
}

const tintas = new Map<Color, string>()
function tinta(color: Color) {
  let texto = tintas.get(color)
  if (!texto) tintas.set(color, (texto = `rgb(${color.join(" ")})`))
  return texto
}

// El resplandor se dibuja una vez por color y después se estampa: con cientos de
// chispas, un degradado por cada una traba el celular.
const sellos = new Map<Color, HTMLCanvasElement>()

export function halo(ctx: CanvasRenderingContext2D, x: number, y: number, radio: number, color: Color, brillo: number) {
  let sello = sellos.get(color)
  if (!sello) {
    sello = document.createElement("canvas")
    sello.width = sello.height = 32
    const s = sello.getContext("2d")!
    const luz = s.createRadialGradient(16, 16, 0, 16, 16, 16)
    const [r, g, b] = color
    luz.addColorStop(0, "rgb(255 255 255 / 1)")
    luz.addColorStop(0.22, `rgb(${r} ${g} ${b} / 0.9)`)
    luz.addColorStop(0.5, `rgb(${r} ${g} ${b} / 0.18)`)
    luz.addColorStop(1, `rgb(${r} ${g} ${b} / 0)`)
    s.fillStyle = luz
    s.fillRect(0, 0, 32, 32)
    sellos.set(color, sello)
  }
  ctx.globalAlpha = brillo
  ctx.drawImage(sello, x - radio, y - radio, radio * 2, radio * 2)
}

/** Chispa del número: sale del 2026, salta y cae en su lugar del 2027. */
interface Viajera {
  desde: { x: number; y: number }
  salto: { x: number; y: number }
  hasta: { x: number; y: number }
  espera: number
  grosor: number
}

const PLATA: Color = [170, 200, 255]
const DESARMA = 0.8

/** El 2026 se deshace en chispas que forman el 2027 justo a la medianoche. */
export class CambioDeNumero {
  private viajeras: Viajera[]

  constructor(desde: { x: number; y: number }[], hasta: { x: number; y: number }[]) {
    const azar = azarSembrado(26)
    const cx = hasta.reduce((s, p) => s + p.x, 0) / hasta.length
    const cy = hasta.reduce((s, p) => s + p.y, 0) / hasta.length
    const ancho = Math.max(...hasta.map((p) => p.x)) - Math.min(...hasta.map((p) => p.x))
    this.viajeras = hasta.map((destino, i) => {
      const origen = desde[i % desde.length]
      const angulo = Math.atan2(origen.y - cy, origen.x - cx) + (azar() - 0.5) * 1.6
      const fuerza = ancho * (0.15 + azar() * 0.55)
      return {
        desde: origen,
        salto: { x: origen.x + Math.cos(angulo) * fuerza, y: origen.y + Math.sin(angulo) * fuerza * 0.8 },
        hasta: destino,
        espera: azar() * 0.22,
        grosor: 1.6 + azar() * 1.5,
      }
    })
  }

  dibujar(ctx: CanvasRenderingContext2D, tiempo: number) {
    if (tiempo < DESARMA || tiempo > MEDIANOCHE + 0.45) return
    ctx.globalCompositeOperation = "lighter"
    const dura = MEDIANOCHE - DESARMA - 0.22
    const apagado = Math.min(1, Math.max(0, (MEDIANOCHE + 0.45 - tiempo) / 0.45))
    for (const v of this.viajeras) {
      const p = Math.min(1, Math.max(0, (tiempo - DESARMA - v.espera) / dura))
      // Salta rápido, queda un instante en el aire y cae con fuerza en su lugar.
      const t = p < 0.4 ? 0.5 * (1 - (1 - p / 0.4) ** 3) : 0.5 + 0.5 * ((p - 0.4) / 0.6) ** 2.6
      const q = 1 - t
      const x = q * q * v.desde.x + 2 * q * t * v.salto.x + t * t * v.hasta.x
      const y = q * q * v.desde.y + 2 * q * t * v.salto.y + t * t * v.hasta.y
      const titilar = 0.75 + 0.25 * Math.sin(tiempo * 30 + v.salto.x)
      halo(ctx, x, y, v.grosor * 1.7, p < 0.35 ? PLATA : ORO, apagado * titilar)
    }
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = "source-over"
  }
}
