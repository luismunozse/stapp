/**
 * Catálogo de dibujos (line art) para el diagrama de daños.
 * Módulo puro: los paths se dibujan igual como <path d> en SVG y con
 * drawSvgPath de pdf-lib (solo comandos absolutos/relativos simples, sin transforms).
 * La base guarda la referencia "<id>@<version>" (ej. "celular@1").
 */

export const VISTAS_DANO = ["frente", "dorso", "lateral", "izquierdo", "derecho"] as const
export type VistaId = (typeof VISTAS_DANO)[number]

export interface VistaDiagrama {
  id: VistaId
  label: string
  viewBox: string
  paths: string[]
}

export interface Diagrama {
  id: string
  version: number
  vistas: VistaDiagrama[]
}

export const DIAGRAMA_GENERICO_ID = "generico"

// ── helpers de trazado (devuelven path data) ────────────────────────────────

const n = (v: number) => String(Math.round(v * 100) / 100)

/** Rectángulo con esquinas redondeadas. */
function rr(x: number, y: number, w: number, h: number, r: number): string {
  return [
    `M${n(x + r)} ${n(y)}`,
    `H${n(x + w - r)}`,
    `A${n(r)} ${n(r)} 0 0 1 ${n(x + w)} ${n(y + r)}`,
    `V${n(y + h - r)}`,
    `A${n(r)} ${n(r)} 0 0 1 ${n(x + w - r)} ${n(y + h)}`,
    `H${n(x + r)}`,
    `A${n(r)} ${n(r)} 0 0 1 ${n(x)} ${n(y + h - r)}`,
    `V${n(y + r)}`,
    `A${n(r)} ${n(r)} 0 0 1 ${n(x + r)} ${n(y)}`,
    "Z",
  ].join(" ")
}

/** Círculo como dos arcos. */
function circ(cx: number, cy: number, r: number): string {
  return `M${n(cx - r)} ${n(cy)} A${n(r)} ${n(r)} 0 1 0 ${n(cx + r)} ${n(cy)} A${n(r)} ${n(r)} 0 1 0 ${n(cx - r)} ${n(cy)} Z`
}

/** Segmento de línea. */
function ln(x1: number, y1: number, x2: number, y2: number): string {
  return `M${n(x1)} ${n(y1)} L${n(x2)} ${n(y2)}`
}

/**
 * Espeja un path en horizontal dentro de un ancho dado. Solo para paths con
 * comandos absolutos M, L, Q, C y Z (todos los números van de a pares x y);
 * un arco cambiaría de sentido.
 */
function espejar(path: string, ancho: number): string {
  let esX = true
  return path.replace(/-?\d+(\.\d+)?/g, (num) => {
    const salida = esX ? n(ancho - Number(num)) : num
    esX = !esX
    return salida
  })
}

const VB_VERTICAL = "0 0 100 200"
const VB_HORIZONTAL = "0 0 200 140"

// ── celular / tablet ────────────────────────────────────────────────────────

const celular: Diagrama = {
  id: "celular",
  version: 1,
  vistas: [
    {
      id: "frente",
      label: "Frente",
      viewBox: VB_VERTICAL,
      paths: [
        rr(10, 4, 80, 192, 12), // carcasa
        rr(15, 20, 70, 160, 3), // pantalla
        rr(40, 10, 20, 3, 1.5), // parlante
        circ(30, 11.5, 2), // cámara frontal
        ln(40, 190, 60, 190), // barra inferior
      ],
    },
    {
      id: "dorso",
      label: "Dorso",
      viewBox: VB_VERTICAL,
      paths: [
        rr(10, 4, 80, 192, 12), // carcasa
        rr(16, 11, 34, 34, 9), // módulo de cámaras
        circ(26, 21, 5),
        circ(26, 35, 5),
        circ(40, 28, 3),
        circ(50, 100, 9), // logo
      ],
    },
  ],
}

const tablet: Diagrama = {
  id: "tablet",
  version: 1,
  vistas: [
    {
      id: "frente",
      label: "Frente",
      viewBox: VB_VERTICAL,
      paths: [
        rr(6, 10, 88, 180, 8), // carcasa
        rr(12, 20, 76, 160, 2), // pantalla
        circ(50, 15, 2), // cámara frontal
        ln(40, 186, 60, 186),
      ],
    },
    {
      id: "dorso",
      label: "Dorso",
      viewBox: VB_VERTICAL,
      paths: [
        rr(6, 10, 88, 180, 8), // carcasa
        rr(12, 16, 24, 24, 7), // módulo de cámara
        circ(24, 28, 5),
        circ(50, 100, 8), // logo
      ],
    },
  ],
}

// ── computadora (notebook) ──────────────────────────────────────────────────

const computadora: Diagrama = {
  id: "computadora",
  version: 1,
  vistas: [
    {
      id: "frente",
      label: "Abierta",
      viewBox: VB_HORIZONTAL,
      paths: [
        rr(30, 6, 140, 80, 6), // tapa
        rr(36, 12, 128, 68, 2), // pantalla
        circ(100, 9, 1.5), // webcam
        "M30 94 H170 L190 128 Q191 134 184 134 H16 Q9 134 10 128 Z", // base
        rr(30, 100, 140, 18, 2), // teclado
        rr(80, 122, 40, 8, 2), // touchpad
      ],
    },
    {
      id: "dorso",
      label: "Tapa cerrada",
      viewBox: VB_HORIZONTAL,
      paths: [
        rr(15, 15, 170, 110, 10), // tapa
        circ(100, 70, 12), // logo
      ],
    },
  ],
}

// ── consola ─────────────────────────────────────────────────────────────────

const consola: Diagrama = {
  id: "consola",
  version: 1,
  vistas: [
    {
      id: "frente",
      label: "Frente",
      viewBox: VB_HORIZONTAL,
      paths: [
        rr(10, 20, 100, 96, 8), // equipo
        ln(22, 32, 98, 32), // ranura de disco
        circ(98, 100, 3), // botón
        // joystick (control)
        "M132 64 Q132 52 146 52 H178 Q192 52 192 64 L196 100 Q197 116 186 116 Q178 116 174 108 L170 100 H154 L150 108 Q146 116 138 116 Q127 116 128 100 Z",
        circ(144, 74, 6), // stick izquierdo
        circ(172, 90, 6), // stick derecho
        circ(180, 70, 2),
      ],
    },
    {
      id: "dorso",
      label: "Dorso",
      viewBox: VB_HORIZONTAL,
      paths: [
        rr(10, 20, 180, 100, 8), // equipo
        rr(24, 40, 22, 12, 2), // HDMI
        rr(54, 40, 14, 12, 2), // USB
        rr(76, 40, 14, 12, 2), // USB
        rr(130, 40, 40, 14, 2), // alimentación
        ln(24, 80, 176, 80), // rejilla de ventilación
        ln(24, 88, 176, 88),
        ln(24, 96, 176, 96),
      ],
    },
  ],
}

// ── smartwatch ──────────────────────────────────────────────────────────────

const smartwatch: Diagrama = {
  id: "smartwatch",
  version: 1,
  vistas: [
    {
      id: "frente",
      label: "Frente",
      viewBox: VB_VERTICAL,
      paths: [
        "M32 70 L36 10 H64 L68 70", // correa superior
        "M32 130 L36 190 H64 L68 130", // correa inferior
        rr(20, 60, 60, 80, 16), // caja
        rr(26, 68, 48, 64, 11), // pantalla
        rr(80, 85, 5, 16, 2), // corona
      ],
    },
    {
      id: "dorso",
      label: "Dorso",
      viewBox: VB_VERTICAL,
      paths: [
        "M32 70 L36 10 H64 L68 70", // correa superior
        "M32 130 L36 190 H64 L68 130", // correa inferior
        rr(20, 60, 60, 80, 16), // caja
        circ(50, 100, 20), // sensor
        circ(50, 100, 10),
      ],
    },
  ],
}

// ── impresora ───────────────────────────────────────────────────────────────

const impresora: Diagrama = {
  id: "impresora",
  version: 1,
  vistas: [
    {
      id: "frente",
      label: "Frente",
      viewBox: VB_HORIZONTAL,
      paths: [
        rr(10, 50, 180, 70, 8), // cuerpo
        "M45 50 V18 Q45 14 49 14 H151 Q155 14 155 18 V50", // bandeja de entrada
        rr(40, 96, 120, 18, 2), // bandeja de salida
        rr(24, 62, 40, 10, 2), // panel
        circ(170, 66, 3), // botón
      ],
    },
    {
      id: "dorso",
      label: "Dorso",
      viewBox: VB_HORIZONTAL,
      paths: [
        rr(10, 40, 180, 80, 8), // cuerpo
        rr(24, 56, 16, 12, 2), // USB
        rr(50, 56, 20, 14, 2), // red
        rr(140, 56, 36, 14, 2), // alimentación
        ln(24, 90, 176, 90), // ventilación
        ln(24, 98, 176, 98),
      ],
    },
  ],
}

// ── vehículos ───────────────────────────────────────────────────────────────
// Izquierdo y derecho son los del vehículo (el izquierdo es el del conductor en
// Argentina), vistos desde afuera: en el izquierdo la trompa apunta a la
// izquierda. El derecho es el mismo dibujo espejado.

const VB_VEHICULO_FRENTE = "0 0 120 90"
const ANCHO_COSTADO = 200
const VB_VEHICULO_COSTADO = `0 0 ${ANCHO_COSTADO} 84`

interface TrazosVehiculo {
  id: string
  frente: string[]
  atras: string[]
  /** Costado izquierdo sin las ruedas; solo M, L, Q, C y Z (se espeja). */
  costado: string[]
  /** Centro y radio de cada rueda en el costado izquierdo. */
  ruedas: { cx: number; cy: number; r: number }[]
}

function vehiculo({ id, frente, atras, costado, ruedas }: TrazosVehiculo): Diagrama {
  const rueda = (cx: number, cy: number, r: number) => [circ(cx, cy, r), circ(cx, cy, r * 0.55)]
  return {
    id,
    version: 1,
    vistas: [
      { id: "frente", label: "Frente", viewBox: VB_VEHICULO_FRENTE, paths: frente },
      { id: "dorso", label: "Atrás", viewBox: VB_VEHICULO_FRENTE, paths: atras },
      {
        id: "izquierdo",
        label: "Izquierdo",
        viewBox: VB_VEHICULO_COSTADO,
        paths: [...costado, ...ruedas.flatMap((r) => rueda(r.cx, r.cy, r.r))],
      },
      {
        id: "derecho",
        label: "Derecho",
        viewBox: VB_VEHICULO_COSTADO,
        paths: [
          ...costado.map((p) => espejar(p, ANCHO_COSTADO)),
          ...ruedas.flatMap((r) => rueda(ANCHO_COSTADO - r.cx, r.cy, r.r)),
        ],
      },
    ],
  }
}

const auto = vehiculo({
  id: "auto",
  frente: [
    "M14 74 L14 48 Q14 42 20 40 L28 37 L37 15 Q39 11 44 11 L76 11 Q81 11 83 15 L92 37 L100 40 Q106 42 106 48 L106 74 Z", // carrocería
    "M33 36 L41 17 Q42 15 45 15 L75 15 Q78 15 79 17 L87 36 Z", // parabrisas
    "M28 37 L92 37", // capó
    "M19 47 L36 50 L34 56 L19 55 Z", // óptica derecha del auto
    "M101 47 L84 50 L86 56 L101 55 Z", // óptica izquierda
    "M42 51 L78 51 L75 58 L45 58 Z", // parrilla
    rr(46, 64, 28, 7, 1), // patente
    "M14 62 L42 62 M78 62 L106 62", // paragolpes
    "M28 33 L19 31 L18 37 L27 37 M92 33 L101 31 L102 37 L93 37", // espejos
    "M17 74 L17 83 L31 83 L31 74 M89 74 L89 83 L103 83 L103 74", // ruedas
  ],
  atras: [
    "M14 74 L14 46 Q14 40 20 38 L28 35 L37 15 Q39 11 44 11 L76 11 Q81 11 83 15 L92 35 L100 38 Q106 40 106 46 L106 74 Z", // carrocería
    "M35 33 L42 17 Q43 15 46 15 L74 15 Q77 15 78 17 L85 33 Z", // luneta
    "M30 38 L90 38 L88 60 L32 60 Z", // baúl
    "M16 43 L30 43 L31 53 L16 54 Z", // farol izquierdo
    "M104 43 L90 43 L89 53 L104 54 Z", // farol derecho
    rr(46, 46, 28, 8, 1), // patente
    "M14 62 L106 62", // paragolpes
    "M17 74 L17 83 L31 83 L31 74 M89 74 L89 83 L103 83 L103 74", // ruedas
  ],
  costado: [
    // carrocería: trompa, capó, parabrisas, techo, luneta, baúl y zócalo
    "M24 66 L10 65 Q6 64 6 58 L7 48 Q8 42 16 40 L56 34 L76 17 Q80 14 86 14 L124 14 Q132 14 138 18 L160 33 L184 37 Q193 39 194 46 L194 60 Q194 65 188 66 L174 66 M142 66 L56 66",
    "M65 34 L80 20 Q82 18 86 18 L103 18 L103 34 Z", // ventanilla delantera
    "M108 18 L124 18 Q130 18 134 21 L149 34 L108 34 Z", // ventanilla trasera
    "M62 36 L62 62 M105.5 34 L105.5 62 M144 35 L140 50", // puertas
    "M92 41 L100 41 M132 41 L139 41", // manijas
    "M8 46 L20 44 L16 51 L7 51", // óptica
    "M194 45 L184 44 L186 52 L194 52", // farol
  ],
  ruedas: [
    { cx: 40, cy: 66, r: 13 },
    { cx: 158, cy: 66, r: 13 },
  ],
})

const camioneta = vehiculo({
  id: "camioneta",
  frente: [
    "M12 70 L12 40 Q12 36 17 35 L28 33 L36 11 Q37 8 41 8 L79 8 Q83 8 84 11 L92 33 L103 35 Q108 36 108 40 L108 70 Z", // carrocería
    "M33 32 L40 13 Q41 12 43 12 L77 12 Q79 12 80 13 L87 32 Z", // parabrisas
    "M28 33 L92 33", // capó
    rr(16, 41, 18, 11, 2), // óptica
    rr(86, 41, 18, 11, 2), // óptica
    rr(39, 40, 42, 15, 2), // parrilla
    "M39 47 L81 47",
    "M12 58 L108 58", // paragolpes
    rr(46, 61, 28, 7, 1), // patente
    "M27 27 L16 25 L16 33 L27 33 M93 27 L104 25 L104 33 L93 33", // espejos
    "M14 70 L14 83 L31 83 L31 70 M89 70 L89 83 L106 83 L106 70", // ruedas
  ],
  atras: [
    "M28 33 L36 11 Q37 8 41 8 L79 8 Q83 8 84 11 L92 33", // cabina
    "M36 32 L42 13 Q43 12 45 12 L75 12 Q77 12 78 13 L84 32 Z", // luneta
    "M12 70 L12 36 Q12 33 16 33 L104 33 Q108 33 108 36 L108 70 Z", // caja
    rr(26, 37, 68, 20, 2), // portón
    rr(52, 41, 16, 4, 1), // manija
    rr(14, 38, 8, 18, 1), // farol
    rr(98, 38, 8, 18, 1), // farol
    "M12 60 L108 60", // paragolpes
    rr(46, 62, 28, 6, 1), // patente
    "M14 70 L14 83 L31 83 L31 70 M89 70 L89 83 L106 83 L106 70", // ruedas
  ],
  costado: [
    "M20 63 L9 63 Q5 62 5 57 L6 41 Q7 36 14 35 L50 31 L66 12 Q69 9 74 9 L112 9 Q117 9 118 13 L121 32 L190 32 Q195 32 195 37 L195 58 Q195 63 190 63 L176 63 M142 63 L54 63", // carrocería
    "M59 31 L70 16 Q72 13 76 13 L88 13 L88 31 Z", // ventanilla delantera
    "M93 13 L110 13 Q113 13 114 16 L116 31 L93 31 Z", // ventanilla trasera
    "M56 33 L56 59 M90.5 31 L90.5 59 M121 32 L121 60", // puertas y caja
    "M78 38 L86 38 M108 38 L116 38", // manijas
    "M125 37 L191 37", // borde de la caja
    "M7 40 L18 38 L16 47 L6 47", // óptica
    "M195 41 L188 41 L188 53 L195 53", // farol
  ],
  ruedas: [
    { cx: 37, cy: 64, r: 15 },
    { cx: 159, cy: 64, r: 15 },
  ],
})

const utilitario = vehiculo({
  id: "utilitario",
  frente: [
    "M16 74 L16 46 Q16 42 20 40 L27 36 L31 9 Q32 5 37 5 L83 5 Q88 5 89 9 L93 36 L100 40 Q104 42 104 46 L104 74 Z", // carrocería
    "M31 35 L35 14 Q36 11 39 11 L81 11 Q84 11 85 14 L89 35 Z", // parabrisas
    "M27 36 L93 36", // capó
    "M20 45 L35 47 L34 56 L20 56 Z", // óptica
    "M100 45 L85 47 L86 56 L100 56 Z", // óptica
    rr(41, 48, 38, 9, 2), // parrilla
    "M16 62 L104 62", // paragolpes
    rr(46, 65, 28, 7, 1), // patente
    "M28 26 L18 24 L18 35 L27 35 M92 26 L102 24 L102 35 L93 35", // espejos
    "M19 74 L19 83 L32 83 L32 74 M88 74 L88 83 L101 83 L101 74", // ruedas
  ],
  atras: [
    "M16 74 L19 11 Q19 5 26 5 L94 5 Q101 5 101 11 L104 74 Z", // carrocería
    "M60 9 L60 66", // unión de las puertas
    rr(27, 13, 28, 20, 2), // vidrio izquierdo
    rr(65, 13, 28, 20, 2), // vidrio derecho
    rr(19, 40, 6, 18, 1), // farol
    rr(95, 40, 6, 18, 1), // farol
    "M54 42 L54 49", // manija
    "M16 66 L104 66", // paragolpes
    rr(66, 50, 24, 7, 1), // patente
    "M19 74 L19 83 L32 83 L32 74 M88 74 L88 83 L101 83 L101 74", // ruedas
  ],
  costado: [
    "M22 68 L10 68 Q6 67 6 62 L7 50 Q8 44 15 41 L36 34 L54 12 Q58 6 66 6 L186 6 Q194 6 194 14 L194 62 Q194 68 188 68 L175 68 M145 68 L52 68", // carrocería
    "M44 34 L58 16 Q61 12 66 12 L82 12 L82 34 Z", // ventanilla
    "M40 36 L40 54 M86 10 L86 64 M136 10 L136 64", // puertas
    "M86 38 L190 38", // riel de la puerta corrediza
    "M74 41 L82 41 M90 44 L90 51", // manijas
    "M8 48 L20 44 L18 54 L7 54", // óptica
    "M194 40 L188 40 L188 56 L194 56", // farol
  ],
  ruedas: [
    { cx: 37, cy: 68, r: 13 },
    { cx: 160, cy: 68, r: 13 },
  ],
})

// ── genérico ────────────────────────────────────────────────────────────────

const generico: Diagrama = {
  id: DIAGRAMA_GENERICO_ID,
  version: 1,
  vistas: [
    {
      id: "frente",
      label: "Frente",
      viewBox: VB_HORIZONTAL,
      paths: [rr(10, 10, 180, 120, 14)],
    },
    {
      id: "dorso",
      label: "Dorso",
      viewBox: VB_HORIZONTAL,
      paths: [rr(10, 10, 180, 120, 14)],
    },
  ],
}

// ── registro ────────────────────────────────────────────────────────────────

const TODOS_LOS_DIAGRAMAS: Diagrama[] = [
  celular,
  tablet,
  computadora,
  consola,
  smartwatch,
  impresora,
  auto,
  camioneta,
  utilitario,
  generico,
]

const REGISTRO: Record<string, Diagrama> = Object.fromEntries(
  TODOS_LOS_DIAGRAMAS.map((d) => [`${d.id}@${d.version}`, d]),
)

/** Código de tipo de dispositivo → id de diagrama. */
const ID_POR_TIPO: Record<string, string> = {
  CELULAR: "celular",
  TABLET: "tablet",
  COMPUTADORA: "computadora",
  CONSOLA: "consola",
  SMARTWATCH: "smartwatch",
  IMPRESORA: "impresora",
  AUTO: "auto",
  CAMIONETA: "camioneta",
  UTILITARIO: "utilitario",
}

/** Última versión registrada de cada id. */
function ultimaVersion(id: string): Diagrama {
  let mejor: Diagrama | undefined
  for (const d of TODOS_LOS_DIAGRAMAS) {
    if (d.id === id && (!mejor || d.version > mejor.version)) mejor = d
  }
  return mejor ?? generico
}

export function refDiagrama(d: Diagrama): string {
  return `${d.id}@${d.version}`
}

export function resolverDiagrama(codigoTipo: string | null | undefined): Diagrama {
  const id = codigoTipo ? ID_POR_TIPO[codigoTipo.toUpperCase()] : undefined
  return id ? ultimaVersion(id) : generico
}

export function diagramaPorRef(ref: string): Diagrama {
  return REGISTRO[ref] ?? generico
}
