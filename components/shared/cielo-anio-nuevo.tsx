"use client"

import { useEffect, useRef, useState } from "react"
import { FuegosArtificiales } from "@/lib/fuegos-artificiales"
import { LienzoFuegos } from "@/lib/fuegos-webgl"

// Escena del saludo de Año Nuevo: la foto del taller, el 2026 que se apaga, las
// bengalas que escriben el 2027 y los fuegos, que iluminan la foto.

// public/anio-nuevo/taller.webp es una foto generada con IA (Canva, 2026-12-30).
// mascara.webp marca qué es cielo (rojo), río (verde) y asfalto mojado (azul).
const FOTO = "/anio-nuevo/taller.webp"
const MASCARA = "/anio-nuevo/mascara.webp"
/** Alturas dentro de la foto, de 0 (arriba) a 1. */
const ORILLA = 0.559
const VEREDA = 0.8
/** El segundo del show que se muestra cuando no se puede animar. */
const POSE = 4.2

// Números de un trazo, en un cuadro de 64x100: el recorrido de cada bengala.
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

/** El recorrido de un número, en su cuadro de 64x100. */
function recorrido(digito: Digito) {
  const trazo = document.createElementNS("http://www.w3.org/2000/svg", "path")
  trazo.setAttribute("d", DIGITOS[digito])
  // Cada consulta es cara en un celular lento: las justas.
  const TRAMOS = 40
  const largo = trazo.getTotalLength()
  return Array.from({ length: TRAMOS + 1 }, (_, i) => trazo.getPointAtLength((largo * i) / TRAMOS))
}

/** Decorativa: sin lector de pantalla. Un toque en el cielo lanza otro fuego. */
export function CieloAnioNuevo() {
  const escena = useRef<HTMLDivElement>(null)
  const foto = useRef<HTMLImageElement>(null)
  const numero = useRef<HTMLDivElement>(null)
  const [estado, setEstado] = useState<"cargando" | "andando" | "sin-fuegos">("cargando")
  const [termino, setTermino] = useState(false)

  useEffect(() => {
    const caja = escena.current!
    const imagen = foto.current!
    const cajaNumero = numero.current!
    // Se crea acá y no en el JSX: al soltarlo queda inservible, y React puede
    // volver a montar el efecto sobre el mismo elemento.
    const tela = document.createElement("canvas")
    tela.className = "anio-lienzo absolute inset-0 h-full w-full"
    let cuadro = 0
    let lienzo: LienzoFuegos | null = null
    let cerrado = false
    const soltar: (() => void)[] = []

    const arrancar = (mascara: HTMLImageElement) => {
      lienzo = LienzoFuegos.crear(tela, imagen, mascara)
      if (!lienzo) return setEstado("sin-fuegos")
      const dibujo = lienzo
      let nitidezMaxima = 2
      const medir = () => {
        const ancho = caja.clientWidth
        const alto = caja.clientHeight
        // La foto ya está ubicada con CSS; el dibujo la copia en el mismo lugar.
        const marco = caja.getBoundingClientRect()
        const agrandado = marco.width / ancho || 1
        const f = imagen.getBoundingClientRect()
        const enEscena = { x: (f.left - marco.left) / agrandado, y: (f.top - marco.top) / agrandado, ancho: f.width / agrandado, alto: f.height / agrandado }
        const orilla = enEscena.y + enEscena.alto * ORILLA
        dibujo.medir({
          ancho, alto, orilla, foto: enEscena,
          vereda: enEscena.y + enEscena.alto * VEREDA,
          nitidez: Math.min(window.devicePixelRatio || 1, nitidezMaxima),
        })
        return { ancho, horizonte: orilla }
      }
      let fuegos = new FuegosArtificiales(medir())
      const recorridos = new Map([..."0267"].map((d) => [d, recorrido(d as Digito)]))
      const ubicarNumeros = () => {
        const { offsetLeft, offsetTop, offsetWidth } = cajaNumero
        const escala = offsetWidth / ANCHO_NUMERO
        const enEscena = (texto: string) =>
          [...texto].map((d, i) => recorridos.get(d)!.map((p) => ({ x: offsetLeft + (p.x + i * PASO) * escala, y: offsetTop + p.y * escala })))
        const [viejo, nuevo] = [enEscena("2026"), enEscena("2027")]
        fuegos.conNumeros(viejo, nuevo)
        dibujo.conNumeros(viejo, nuevo)
      }

      let quieto = dibujo.sinPlaca || window.matchMedia("(prefers-reduced-motion: reduce)").matches
      // Una imagen fija del mejor momento, con las estelas que traería.
      const posar = () => {
        quieto = true
        cancelAnimationFrame(cuadro)
        cuadro = 0
        fuegos = new FuegosArtificiales(medir())
        ubicarNumeros()
        while (fuegos.tiempo < POSE) {
          fuegos.avanzar(1 / 60)
          if (fuegos.tiempo > POSE - 0.9) dibujo.trazar(fuegos, 1 / 60)
        }
        dibujo.dibujar(fuegos, 1 / 240)
      }

      let anterior = 0
      let lentos = 0
      const paso = (ahora: number) => {
        const demora = anterior ? ahora - anterior : 0
        anterior = ahora
        // Si no llega a 30 cuadros por segundo, menos nitidez; si ni así, imagen fija.
        if (demora > 34 && ++lentos % 10 === 0) {
          if (nitidezMaxima > 0.75) {
            nitidezMaxima = nitidezMaxima > 1 ? 1 : 0.75
            fuegos.medir(medir())
          } else if (demora > 80) return posar()
        }
        fuegos.avanzar(demora / 1000)
        dibujo.dibujar(fuegos, Math.min(demora / 1000, 0.1))
        // Terminado el show no queda nada corriendo.
        cuadro = fuegos.terminado ? 0 : requestAnimationFrame(paso)
        if (!cuadro) setTermino(true)
      }

      caja.insertBefore(tela, imagen.nextSibling)
      setEstado("andando")
      if (quieto) posar()
      else {
        ubicarNumeros()
        cuadro = requestAnimationFrame(paso)
      }

      const tocar = (e: PointerEvent) => {
        const marco = caja.getBoundingClientRect()
        const y = e.clientY - marco.top
        if (quieto || y > marco.height * 0.6) return
        fuegos.lanzar(e.clientX - marco.left, y)
        setTermino(false)
        if (!cuadro) {
          anterior = 0
          cuadro = requestAnimationFrame(paso)
        }
      }
      caja.addEventListener("pointerdown", tocar)
      let recienMedido = true
      const observador = new ResizeObserver(() => {
        // Avisa una vez al empezar, con el tamaño que ya se midió.
        if (recienMedido) return void (recienMedido = false)
        if (quieto) return posar()
        fuegos.medir(medir())
        ubicarNumeros()
        if (!cuadro) dibujo.dibujar(fuegos, 0)
      })
      observador.observe(caja)
      const perdido = (e: Event) => {
        e.preventDefault()
        cancelAnimationFrame(cuadro)
        tela.remove()
        setEstado("sin-fuegos")
      }
      tela.addEventListener("webglcontextlost", perdido)
      soltar.push(
        () => caja.removeEventListener("pointerdown", tocar),
        () => observador.disconnect(),
        () => tela.removeEventListener("webglcontextlost", perdido)
      )
    }

    const mascara = new Image()
    mascara.src = MASCARA
    Promise.all([imagen.decode(), mascara.decode()]).then(
      () => cerrado || arrancar(mascara),
      () => cerrado || setEstado("sin-fuegos")
    )
    return () => {
      cerrado = true
      cancelAnimationFrame(cuadro)
      soltar.forEach((f) => f())
      lienzo?.liberar()
      tela.remove()
    }
  }, [])

  return (
    <div ref={escena} aria-hidden="true" className="absolute inset-0 cursor-pointer select-none overflow-hidden bg-[#050a14]">
      {/* eslint-disable-next-line @next/next/no-img-element -- el dibujo necesita el archivo tal cual */}
      <img
        ref={foto}
        src={FOTO}
        alt=""
        draggable={false}
        className="absolute -bottom-[7%] left-1/2 w-[104%] max-w-none -translate-x-1/2 [mask-image:linear-gradient(to_bottom,transparent,black_20%)] md:bottom-0 md:h-[61%] md:w-auto md:-translate-x-[49.5%]"
      />
      {/* Marca dónde va el número; solo se ve si no se pueden dibujar los fuegos. */}
      <div
        ref={numero}
        className="absolute left-1/2 top-[8%] -ml-[84px] w-[168px] md:top-[11%] md:-ml-[140px] md:w-[280px]"
        style={{ aspectRatio: `${ANCHO_NUMERO} / 100` }}
      >
        {estado === "sin-fuegos" && (
          <Numero texto="2027" id="anio-numero">
            <linearGradient id="anio-oro" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#fff3c9" />
              <stop offset=".45" stopColor="#ffcf66" />
              <stop offset=".55" stopColor="#f0a83a" />
              <stop offset="1" stopColor="#ffe19a" />
            </linearGradient>
            <rect x="-5" y="-5" width={ANCHO_NUMERO + 10} height="110" fill="url(#anio-oro)" />
          </Numero>
        )}
      </div>
      {estado === "andando" && termino && (
        <p className="anio-pista pointer-events-none absolute inset-x-0 top-[40%] text-center text-xs font-medium text-slate-300">
          Tocá el cielo para lanzar otro
        </p>
      )}
    </div>
  )
}
