"use client"

import { useEffect, useRef, useState } from "react"
import { CambioDeNumero, FuegosArtificiales } from "@/lib/fuegos-artificiales"

// Escena del saludo de Año Nuevo: cielo, 2026 → 2027, fuegos (canvas), ciudad
// con río y el taller. Las apariciones están en app/globals.css ("anio-").

// Números de trazo dibujados a mano, en un cuadro de 64x100: sirven como dibujo y
// como lista de puntos para las chispas que los forman.
const DIGITOS = {
  "0": "M10 32a22 22 0 0 1 44 0v36a22 22 0 0 1-44 0z",
  "2": "M10 34v-2a22 22 0 0 1 44 0c0 13-7 21-15 30L12 90h44",
  "6": "M46 10C26 22 10 44 10 68a22 22 0 0 0 44 0a22 22 0 0 0-44 0",
  "7": "M8 10h46L27 92",
} as const
type Digito = keyof typeof DIGITOS
const PASO = 72
const ANCHO_NUMERO = PASO * 4 - 8

function Numero({ texto, id, children }: { texto: string; id: string; children: React.ReactNode }) {
  return (
    <svg viewBox={`0 0 ${ANCHO_NUMERO} 100`} className="absolute inset-0 h-full w-full overflow-visible">
      <mask id={id} maskUnits="userSpaceOnUse" x="-10" y="-10" width={ANCHO_NUMERO + 20} height="120">
        {/* Doble línea: un trazo grueso ahuecado, con otro fino adentro. */}
        {([["#fff", 19], ["#000", 12.5], ["#fff", 6]] as const).map(([color, grosor]) => (
          <g key={grosor} fill="none" stroke={color} strokeWidth={grosor} strokeLinejoin="round" strokeLinecap="round">
            {[...texto].map((d, i) => (
              <path key={i} d={DIGITOS[d as Digito]} transform={`translate(${i * PASO} 0)`} />
            ))}
          </g>
        ))}
      </mask>
      <g mask={`url(#${id})`}>{children}</g>
    </svg>
  )
}

/** Puntos repartidos sobre el trazo de un número, en su cuadro de 64x100. */
function puntosDeDigito(digito: Digito, cantidad: number) {
  // Suelto y no el que está en pantalla: medir ese obliga a recalcular la página.
  const trazo = document.createElementNS("http://www.w3.org/2000/svg", "path")
  trazo.setAttribute("d", DIGITOS[digito])
  // Cada consulta es cara en un celular lento: pocas, y entre ellas una recta.
  const TRAMOS = 27
  const largo = trazo.getTotalLength()
  const guia = Array.from({ length: TRAMOS + 1 }, (_, i) => trazo.getPointAtLength((largo * i) / TRAMOS))
  return Array.from({ length: cantidad }, (_, i) => {
    const lugar = (TRAMOS * i) / cantidad
    const a = guia[Math.floor(lugar)]
    const b = guia[Math.floor(lugar) + 1]
    const resto = lugar % 1
    // Tres hileras: los dos bordes y el centro.
    const corrida = ((i % 3) - 1) * 5
    return { x: a.x + (b.x - a.x) * resto + corrida, y: a.y + (b.y - a.y) * resto + corrida }
  })
}

// Ciudad: se arma una vez, siempre igual. Medidas en un cuadro de 900x200 en el
// que solo el centro (unos 420) se ve seguro en todas las pantallas.
const RIBERA = 128
function edificios(semilla: number, minimo: number, maximo: number, ventanas: boolean) {
  let a = semilla
  const azar = () => ((a = (a * 16807) % 2147483647) - 1) / 2147483646
  let cuerpo = ""
  let luces = ""
  for (let x = -10; x < 910; ) {
    const ancho = 16 + Math.floor(azar() * 22)
    const alto = minimo + Math.floor(azar() * (maximo - minimo))
    const y = RIBERA - alto
    cuerpo += `M${x} ${RIBERA}V${y}h${ancho}V${RIBERA}z`
    if (azar() > 0.72) cuerpo += `M${x + ancho / 2 - 0.6} ${y}v-9h1.2v9z`
    if (ventanas) {
      for (let vy = y + 5; vy < RIBERA - 5; vy += 6) {
        for (let vx = x + 4; vx < x + ancho - 4; vx += 5) {
          // Detrás del cartel y del taller no: asomarían pedazos por los bordes.
          const tapada = vx > 330 && vx < 476
          if (azar() > 0.66 && !tapada) luces += `M${vx} ${vy}h2.2v2.8h-2.2z`
        }
      }
    }
    x += ancho + (azar() > 0.7 ? 5 : 0)
  }
  return { cuerpo, luces }
}
const LEJOS = edificios(77, 34, 78, false)
const CERCA = edificios(2027, 14, 54, true)

function Persona({ x, alto = 1, children }: { x: number; alto?: number; children?: React.ReactNode }) {
  return (
    <g transform={`translate(${x} 183) scale(${alto})`}>
      <path d="M-4.2 0l.9-14h6.6l.9 14H1.2L0-9l-1.2 9z" />
      <path d="M-4.6-12.5l-.7-9q-.2-4 3.3-4h4q3.5 0 3.3 4l-.7 9z" />
      <circle cy="-30" r="3.7" />
      <g fill="none" stroke="#070b1f" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        {children}
      </g>
    </g>
  )
}

function Ciudad() {
  return (
    <svg viewBox="0 0 900 200" preserveAspectRatio="xMidYMax slice" className="h-full w-full">
      <defs>
        <linearGradient id="anio-lejos" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#25357c" />
          <stop offset="1" stopColor="#3a4a9a" />
        </linearGradient>
        <linearGradient id="anio-cerca" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#111b4a" />
          <stop offset="1" stopColor="#1a2660" />
        </linearGradient>
        <linearGradient id="anio-calle" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#10183f" />
          <stop offset="1" stopColor="#0a1030" />
        </linearGradient>
        <linearGradient id="anio-pared" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#8c3a22" />
          <stop offset="1" stopColor="#4f1b14" />
        </linearGradient>
        <linearGradient id="anio-interior" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffe9b0" />
          <stop offset="1" stopColor="#f7a944" />
        </linearGradient>
        <linearGradient id="anio-derrame" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffc569" stopOpacity=".6" />
          <stop offset="1" stopColor="#ffc569" stopOpacity="0" />
        </linearGradient>
        <radialGradient id="anio-tibio">
          <stop offset="0" stopColor="#ffb75a" stopOpacity=".42" />
          <stop offset="1" stopColor="#ffb75a" stopOpacity="0" />
        </radialGradient>
        <pattern id="anio-toldo" width="12" height="20" patternUnits="userSpaceOnUse" x="346">
          <rect width="6" height="20" fill="#fbbf24" />
          <rect x="6" width="6" height="20" fill="#fff4d6" />
        </pattern>
      </defs>

      <path d={LEJOS.cuerpo} fill="url(#anio-lejos)" opacity=".75" />
      <path d={CERCA.cuerpo} fill="url(#anio-cerca)" />
      <path d={CERCA.luces} fill="#ffd98a" opacity=".85" />

      {/* La ciudad en el agua, dada vuelta y aplastada */}
      <g transform={`translate(0 ${RIBERA * 1.6}) scale(1 -.6)`} opacity=".4">
        <path d={CERCA.cuerpo} fill="#0c1440" />
        <path d={CERCA.luces} fill="#ffd98a" opacity=".55" />
      </g>
      <g stroke="#bcd0ff" strokeWidth=".7" strokeLinecap="round" opacity=".28">
        <path d="M236 137h26M300 150h40M496 139h30M560 152h46M620 141h22M180 156h30M690 158h34M120 143h24M760 146h26" />
      </g>

      {/* Vereda */}
      <path d="M0 172q220-6 450-3t450-2v34H0z" fill="url(#anio-calle)" />
      <path d="M0 172q220-6 450-3t450-2" stroke="#5a6cc0" strokeWidth=".8" fill="none" opacity=".5" />

      <ellipse cx="402" cy="150" rx="120" ry="62" fill="url(#anio-tibio)" />

      {/* Taller */}
      <rect x="340" y="104" width="126" height="79" fill="url(#anio-pared)" />
      <rect x="335" y="99" width="136" height="8" rx="1.5" fill="#33100f" />
      <path d="M374 99v-6M432 99v-6" stroke="#33100f" strokeWidth="2.5" />
      <rect x="362" y="76" width="82" height="19" rx="3" fill="#0d1540" stroke="#ffc95c" strokeWidth="1.3" />
      <text x="403" y="90" textAnchor="middle" fontSize="12.5" fontWeight="800" letterSpacing="2" fill="#ffd98a">
        TALLER
      </text>
      {/* Vidriera con el banco de trabajo */}
      <rect x="349" y="126" width="60" height="38" rx="1.5" fill="url(#anio-interior)" stroke="#2b0d0c" strokeWidth="2" />
      <g fill="#6b2f13">
        <path d="M379 127v7M372 139q0-6 7-6t7 6z" stroke="#6b2f13" strokeWidth="1" />
        <rect x="351" y="155" width="56" height="3" />
        <rect x="355" y="158" width="2.5" height="5" />
        <rect x="400" y="158" width="2.5" height="5" />
        <rect x="358" y="146" width="6" height="9" rx="1" />
        <rect x="367" y="150" width="11" height="5" rx="1" />
        <path d="M389 155v-6h-3v-3h11v3h-3v6z" />
      </g>
      <path d="M346 117h66l3 10q-3 4-6 0-3 4-6 0-3 4-6 0-3 4-6 0-3 4-6 0-3 4-6 0-3 4-6 0-3 4-6 0-3 4-6 0-3 4-6 0-3 4-6 0-3 4-6 0z" fill="url(#anio-toldo)" />
      {/* Persiana a medio subir: ya terminaron, la luz sale a la vereda */}
      <rect x="420" y="121" width="38" height="62" fill="url(#anio-interior)" />
      <rect x="420" y="121" width="38" height="24" fill="#8d97b8" />
      <path d="M420 126h38M420 131h38M420 136h38M420 141h38" stroke="#5d6789" strokeWidth="1" />
      <rect x="420" y="144" width="38" height="2.5" fill="#424b6b" />
      <rect x="420" y="121" width="38" height="62" fill="none" stroke="#2b0d0c" strokeWidth="2" />
      <path d="M420 183h38l26 17h-84z" fill="url(#anio-derrame)" />

      {/* Guirnalda de lamparitas hasta el poste */}
      <path d="M622 183V94" stroke="#070b1f" strokeWidth="2.5" />
      <path d="M470 103q76 34 152-7" stroke="#070b1f" strokeWidth="1" fill="none" />
      <g className="anio-lamparitas" fill="#ffdf94">
        {[0.1, 0.24, 0.38, 0.52, 0.66, 0.8, 0.92].map((t) => (
          <circle key={t} cx={470 + 152 * t} cy={103 + 68 * t * (1 - t) - 7 * t * t + 2} r="2.4" />
        ))}
      </g>

      {/* Los del taller, afuera mirando el cielo */}
      <g fill="#070b1f">
        <Persona x={496} alto={1.34}>
          <path d="M-4-22l-6-10M4-22l6-10" />
        </Persona>
        <Persona x={524} alto={1.24}>
          <path d="M4-22l7-5M-4-22l-2 8" />
        </Persona>
        <Persona x={560} alto={1.38}>
          <path d="M4-22l3 9M-4-22l-8-7" />
        </Persona>
        <path d="M537 143.5h5.8l-1.2 6.5h-3.4z" fill="#ffdf94" />
        {/* El perro del taller */}
        <g transform="translate(580 183) scale(1.3)">
          <path d="M0 0v-7q-1-4 3-4h8l2-5 1.5 2.5 4 1-1.5 3-2.5.5v9h-2v-6H3.5v6z" />
          <path d="M0-8q-4-1-4-6" fill="none" stroke="#070b1f" strokeWidth="1.6" strokeLinecap="round" />
        </g>
      </g>
    </svg>
  )
}

const ESTRELLAS = [
  [6, 12], [13, 34], [21, 7], [29, 22], [38, 5], [47, 41], [55, 9], [63, 30], [71, 6], [79, 19], [87, 37], [94, 10], [33, 47], [90, 52], [8, 55],
]

/** Decorativa: sin lector de pantalla. Un toque en el cielo lanza otro fuego. */
export function CieloAnioNuevo() {
  const escena = useRef<HTMLDivElement>(null)
  const lienzo = useRef<HTMLCanvasElement>(null)
  const numero = useRef<HTMLDivElement>(null)
  const ciudad = useRef<HTMLDivElement>(null)
  const destello = useRef<HTMLDivElement>(null)
  const [toco, setToco] = useState(false)

  useEffect(() => {
    const caja = escena.current
    const tela = lienzo.current
    const cajaNumero = numero.current
    const cajaCiudad = ciudad.current
    const ctx = tela?.getContext("2d")
    // Sin canvas queda la escena con el 2027, que ya es un saludo completo.
    if (!caja || !tela || !cajaNumero || !cajaCiudad || !ctx) return

    let ribera = 0
    let hondo = 0
    let nitidezMaxima = 2
    const medir = () => {
      const ancho = caja.clientWidth
      const alto = caja.clientHeight
      const nitidez = Math.min(window.devicePixelRatio || 1, nitidezMaxima)
      tela.width = Math.round(ancho * nitidez)
      tela.height = Math.round(alto * nitidez)
      const escala = Math.max(ancho / 900, cajaCiudad.clientHeight / 200)
      ribera = alto - (200 - RIBERA) * escala
      hondo = 46 * escala
      return { ancho, alto, horizonte: ribera }
    }
    const fuegos = new FuegosArtificiales(medir())
    let cambio: CambioDeNumero | undefined
    const armarCambio = () => {
      const { offsetLeft, offsetTop, offsetWidth } = cajaNumero
      const escala = offsetWidth / ANCHO_NUMERO
      const porDigito = caja.clientWidth < 360 ? 90 : 130
      const puntos = new Map([..."0267"].map((d) => [d, puntosDeDigito(d as Digito, porDigito)]))
      const enEscena = (texto: string) =>
        [...texto].flatMap((d, i) =>
          puntos.get(d)!.map((p) => ({ x: offsetLeft + (p.x + i * PASO) * escala, y: offsetTop + p.y * escala }))
        )
      cambio = new CambioDeNumero(enEscena("2026"), enEscena("2027"))
    }

    const dibujar = () => {
      const nitidez = tela.width / caja.clientWidth
      ctx.setTransform(nitidez, 0, 0, nitidez, 0, 0)
      ctx.clearRect(0, 0, caja.clientWidth, caja.clientHeight)
      fuegos.dibujar(ctx)
      cambio?.dibujar(ctx, fuegos.tiempo)
      fuegos.reflejar(ctx, hondo)
      if (destello.current) destello.current.style.opacity = String(fuegos.luz * 0.5)
    }

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      // Una foto fija del mejor momento.
      while (fuegos.tiempo < 3.45) fuegos.avanzar(1 / 60)
      dibujar()
      return
    }

    let cuadro = 0
    let anterior = 0
    let lentos = 0
    const paso = (ahora: number) => {
      const demora = anterior ? ahora - anterior : 0
      fuegos.avanzar(demora / 1000)
      anterior = ahora
      // Si el teléfono no llega a 30 cuadros por segundo, menos nitidez.
      if (demora > 34 && ++lentos === 8 && nitidezMaxima > 1) {
        nitidezMaxima = 1
        fuegos.medir(medir())
      }
      if (!cambio && fuegos.tiempo > 0.6) armarCambio()
      dibujar()
      // Terminado el show no queda nada corriendo.
      cuadro = fuegos.terminado ? 0 : requestAnimationFrame(paso)
    }
    cuadro = requestAnimationFrame(paso)

    const tocar = (e: PointerEvent) => {
      const marco = caja.getBoundingClientRect()
      const y = e.clientY - marco.top
      if (y > ribera - 10) return
      fuegos.lanzar(e.clientX - marco.left, y)
      setToco(true)
      if (!cuadro) {
        anterior = 0
        cuadro = requestAnimationFrame(paso)
      }
    }
    caja.addEventListener("pointerdown", tocar)
    const observador = new ResizeObserver(() => {
      fuegos.medir(medir())
      if (!cuadro) dibujar()
    })
    observador.observe(caja)
    return () => {
      cancelAnimationFrame(cuadro)
      caja.removeEventListener("pointerdown", tocar)
      observador.disconnect()
    }
  }, [])

  return (
    <div
      ref={escena}
      aria-hidden="true"
      className="absolute inset-0 cursor-pointer select-none overflow-hidden bg-gradient-to-b from-[#050919] via-[#13205a] via-60% to-[#3d3f8f]"
    >
      <svg className="absolute inset-0 h-full w-full" fill="#dfe8ff">
        {ESTRELLAS.map(([x, y], i) => (
          <circle key={x} cx={`${x}%`} cy={`${y}%`} r={i % 3 === 0 ? 1.1 : 0.7} opacity={i % 2 ? 0.5 : 0.85} />
        ))}
      </svg>
      <div
        ref={destello}
        className="absolute inset-0 opacity-0 [background:radial-gradient(120%_80%_at_50%_30%,rgb(255_214_150_/_0.55),transparent_70%)]"
      />
      <canvas ref={lienzo} className="absolute inset-0 h-full w-full" />
      <div ref={ciudad} className="absolute inset-x-0 bottom-0 h-[58%] md:h-[46%]">
        <Ciudad />
      </div>
      <div
        ref={numero}
        className="absolute left-1/2 top-[8%] -ml-[84px] w-[168px] md:top-[15%] md:-ml-[140px] md:w-[280px]"
        style={{ aspectRatio: `${ANCHO_NUMERO} / 100` }}
      >
        <div className="anio-halo absolute -inset-x-[22%] -inset-y-[70%] [background:radial-gradient(closest-side,rgb(255_190_80_/_0.34),transparent)]" />
        <div className="anio-viejo absolute inset-0">
          <Numero texto="2026" id="anio-numero-viejo">
            <rect x="-5" y="-5" width={ANCHO_NUMERO + 10} height="110" fill="#b9cdff" />
          </Numero>
        </div>
        <div className="anio-nuevo absolute inset-0">
          <Numero texto="2027" id="anio-numero-nuevo">
            <linearGradient id="anio-oro" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#fff3c9" />
              <stop offset=".45" stopColor="#ffcf66" />
              <stop offset=".55" stopColor="#f0a83a" />
              <stop offset="1" stopColor="#ffe19a" />
            </linearGradient>
            <linearGradient id="anio-reflejo">
              <stop offset="0" stopColor="#fff" stopOpacity="0" />
              <stop offset=".5" stopColor="#fff" stopOpacity=".95" />
              <stop offset="1" stopColor="#fff" stopOpacity="0" />
            </linearGradient>
            <rect x="-5" y="-5" width={ANCHO_NUMERO + 10} height="110" fill="url(#anio-oro)" />
            <rect className="anio-reflejo" x="-90" y="-5" width="80" height="110" fill="url(#anio-reflejo)" />
          </Numero>
        </div>
      </div>
      {!toco && (
        <p className="anio-pista pointer-events-none absolute inset-x-0 top-[42%] text-center text-xs font-medium text-slate-300 motion-reduce:hidden">
          Tocá el cielo para lanzar otro
        </p>
      )}
    </div>
  )
}
