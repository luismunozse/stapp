import { DATOS_POR_CHISPA, MAXIMO_CHISPAS, MAXIMO_HUMO, MAXIMO_LUCES, azarSembrado, type FuegosArtificiales, type Punto } from "@/lib/fuegos-artificiales"

/**
 * Dibuja los fuegos (lib/fuegos-artificiales.ts) sobre la foto del taller con
 * WebGL2, como los vería una cámara: la luz se suma sin tope, las estelas se
 * enfrían, lo muy brillante se desborda y cada explosión ilumina el humo, la
 * pared, el río y el asfalto mojado.
 *
 * En cada cuadro: estelas → escena (estelas + puntas + números) → resplandor →
 * humo → foto con todo encima.
 */

const PANTALLA = `#version 300 es
out vec2 vUv;
void main() {
  vUv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(vUv * 2. - 1., 0, 1);
}`

const COPIAR = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 sale;
uniform sampler2D uTextura; uniform vec3 uFactor; uniform vec4 uCalma;
void main() {
  // Detrás del número los fuegos bajan un poco: el 2027 se lee siempre.
  vec2 d = (vUv - uCalma.xy) / uCalma.zw;
  float calma = 1. - .62 * (1. - smoothstep(.7, 1.25, pow(pow(abs(d.x), 4.) + pow(abs(d.y), 4.), .25)));
  sale = vec4(texture(uTextura, vUv).rgb * uFactor * calma, 1);
}`

// Un segmento con grosor: cuatro esquinas por chispa. Las líneas de WebGL miden
// siempre un píxel, y en pantallas nítidas parecen pelos.
const SEGMENTO = `
uniform vec2 uTam; uniform float uGrosor;
out float vCruza;
void segmento(vec2 a, vec2 b) {
  float punta = float(gl_VertexID >> 1), lado = float(gl_VertexID & 1) * 2. - 1.;
  vec2 d = b - a;
  float largo = length(d);
  vec2 n = largo > .001 ? d / largo : vec2(1, 0);
  vec2 p = mix(a - n * uGrosor * .4, b + n * uGrosor * .4, punta) + vec2(-n.y, n.x) * lado * uGrosor;
  vCruza = lado;
  gl_Position = vec4(p.x / uTam.x * 2. - 1., 1. - p.y / uTam.y * 2., 0, 1);
}`

const ESTELA = `#version 300 es
layout(location=0) in vec4 aTramo; layout(location=1) in vec4 aColor;
uniform float uCuadros;
out vec3 vColor;
${SEGMENTO}
void main() {
  // Cuanto más rápido pasa, menos tiempo expone cada punto: el centro de la
  // explosión no se quema y la estela se enciende al frenar.
  float rapidez = distance(aTramo.xy, aTramo.zw) / uCuadros;
  vColor = aColor.rgb / (.55 + rapidez * .22);
  segmento(aTramo.xy, aTramo.zw);
}`

const CABEZA = `#version 300 es
layout(location=0) in vec4 aTramo; layout(location=1) in vec4 aColor;
uniform vec2 uTam; uniform float uPunto;
out vec3 vColor;
void main() {
  vColor = aColor.rgb * aColor.a;
  gl_PointSize = uPunto * (.6 + .4 * aColor.a);
  gl_Position = vec4(aTramo.z / uTam.x * 2. - 1., 1. - aTramo.w / uTam.y * 2., 0, 1);
}`

// Los números quedan escritos como en una foto larga de una bengala: un trazo al
// rojo blanco rodeado de miles de chispitas congeladas.
const PELO = `#version 300 es
layout(location=0) in vec4 aTramo; layout(location=1) in vec2 aDatos;
uniform float uEscrito, uBrillo, uTiempo;
out vec3 vColor;
${SEGMENTO}
void main() {
  float lugar = aDatos.x, azar = aDatos.y, lejos = float(gl_VertexID >> 1);
  float recien = smoothstep(uEscrito - .22, uEscrito, lugar) * step(uEscrito, .999);
  vec3 color = mix(vec3(1., .72, .36), vec3(1., .26, .03), lejos);
  color = mix(color, vec3(1.7, 1.35, .95), recien * (1. - lejos * .6));
  // Al apagarse se enfría: primero se va el blanco, queda la brasa.
  color *= mix(vec3(1., .3, .1), vec3(1), smoothstep(.2, 1., uBrillo));
  float titila = .72 + .4 * sin(uTiempo * (7. + azar * 9.) + azar * 40.);
  vColor = lugar <= uEscrito ? color * titila * uBrillo * (1.1 - lejos) : vec3(0);
  segmento(aTramo.xy, aTramo.zw);
}`

const LINEA = `#version 300 es
precision highp float;
in vec3 vColor; in float vCruza; out vec4 sale;
uniform float uFuerza;
void main() { sale = vec4(vColor * uFuerza * exp(-vCruza * vCruza * 4.), 1); }`

const PUNTO = `#version 300 es
precision highp float;
in vec3 vColor; out vec4 sale;
uniform float uFuerza;
void main() {
  vec2 d = gl_PointCoord * 2. - 1.;
  sale = vec4(vColor * uFuerza * exp(-dot(d, d) * 3.5), 1);
}`

const BAJAR = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 sale;
uniform sampler2D uTextura; uniform vec2 uPixel;
void main() {
  vec3 c = texture(uTextura, vUv).rgb * .25;
  for (int i = 0; i < 4; i++) {
    vec2 d = vec2(i % 2 == 0 ? -1. : 1., i < 2 ? -1. : 1.);
    c += texture(uTextura, vUv + d * uPixel).rgb * .1875;
  }
  sale = vec4(min(c, vec3(24)), 1);
}`

const SUBIR = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 sale;
uniform sampler2D uTextura; uniform vec2 uPixel; uniform float uFuerza;
void main() {
  vec3 c = texture(uTextura, vUv).rgb * .25;
  for (int i = 0; i < 4; i++) {
    float a = float(i) * 1.5708;
    c += texture(uTextura, vUv + vec2(cos(a), sin(a)) * uPixel).rgb * .125;
    c += texture(uTextura, vUv + vec2(cos(a + .7854), sin(a + .7854)) * uPixel * 1.414).rgb * .0625;
  }
  sale = vec4(c * uFuerza, 1);
}`

const RUIDO = `
float azar(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float ruido(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(azar(i), azar(i + vec2(1, 0)), f.x), mix(azar(i + vec2(0, 1)), azar(i + 1.), f.x), f.y);
}`

const HUMO = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 sale;
uniform vec2 uTam; uniform float uTiempo, uEscala; uniform int uCuantos;
uniform vec4 uHumo[${MAXIMO_HUMO}]; uniform vec3 uColor[${MAXIMO_HUMO}];
${RUIDO}
void main() {
  vec2 p = vUv * uTam;
  vec3 c = vec3(0);
  for (int i = 0; i < uCuantos; i++) {
    vec2 d = (p - uHumo[i].xy) / uHumo[i].z;
    float cerca = dot(d, d);
    if (cerca > 4.) continue;
    vec2 q = p * .021 / uEscala + uHumo[i].w;
    q += ruido(q * 1.7 + uTiempo * .12) * .9;
    float forma = ruido(q) * .55 + ruido(q * 2.3) * .3 + ruido(q * 5.1) * .15;
    c += uColor[i] * exp(-cerca * 1.5) * smoothstep(.28, .8, forma);
  }
  sale = vec4(c, 1);
}`

const REVELAR = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 sale;
uniform sampler2D uEscena, uBrillo, uVelo, uHumo, uFoto, uMascara;
uniform vec2 uTam; uniform vec4 uMarco; uniform vec2 uOrillas;
uniform float uTiempo, uEscala; uniform int uLuces;
uniform vec3 uLuz[${MAXIMO_LUCES + 1}]; uniform vec3 uLuzColor[${MAXIMO_LUCES + 1}];
${RUIDO}
vec3 cielo(vec2 p) {
  vec2 uv = p / uTam;
  return texture(uEscena, uv).rgb + texture(uBrillo, uv).rgb * .75 + texture(uHumo, uv).rgb;
}
// El cielo visto en una superficie: dado vuelta, aplastado y roto por las ondas.
vec3 reflejo(vec2 p, float orilla, float aplasta, float onda) {
  float hondo = max(orilla - p.y, 0.);
  float corrida = (ruido(vec2(p.x * .035, p.y * 1.1 + uTiempo * 1.6)) - .5) * onda * (1. + hondo * .05);
  vec3 c = vec3(0);
  for (int i = 0; i < 6; i++) {
    float k = (float(i) - 2.5) * (.8 + hondo * .1);
    vec2 q = vec2(p.x + corrida * (1. + float(i) * .15), orilla + max(hondo + k, 0.) * aplasta);
    if (q.y < uTam.y) c += cielo(q);
  }
  return c / 6. * (.35 + 1.3 * ruido(vec2(p.x * .09, p.y * 1.9 + uTiempo * 2.2)));
}
void main() {
  vec2 p = vUv * uTam;
  vec2 f = (p - uMarco.xy) / uMarco.zw;
  vec2 enFoto = vec2(f.x, 1. - min(f.y, .995));
  vec3 foto = texture(uFoto, enFoto).rgb;
  vec3 zonas = f.y > .995 ? vec3(1, 0, 0) : texture(uMascara, enFoto).rgb;
  // La foto termina antes que el cielo: hacia su borde, un tono liso para seguirla.
  foto = mix(foto, textureLod(uFoto, vec2(.35, .03), 4.).rgb, smoothstep(.88, .99, f.y) * zonas.r);
  vec3 c = pow(foto, vec3(2.2)) * mix(1., .5, smoothstep(.8, 1.7, f.y));

  vec3 llega = vec3(0);
  for (int i = 0; i < uLuces; i++) {
    float d = distance(p, uLuz[i].xy) / (190. * uEscala);
    llega += uLuzColor[i] * uLuz[i].z / (1. + d * d);
  }
  // La foto sin aclarar ya sirve como color propio de cada cosa.
  c += pow(foto, vec3(.85)) * llega * mix(1.5, .1, zonas.r) * mix(1., .35, zonas.g);
  c += llega * zonas.r * .012;

  c += cielo(p) * zonas.r;
  // Adelante del cielo solo llega el velo de luz, nunca el dibujo de una chispa.
  c += texture(uVelo, vUv).rgb * .3 * (1. - zonas.r);
  if (zonas.g > .01) c += reflejo(p, uOrillas.x, 4.6, 9. * uEscala) * zonas.g * .62;
  if (zonas.b > .01) c += reflejo(p, uOrillas.y, 5.5, 5. * uEscala) * zonas.b * (.1 + foto.r * .9) * .55;

  // Lo quemado se va al blanco, como en una cámara; lo demás queda como en la foto.
  float pico = max(c.r, max(c.g, c.b));
  c = mix(c, vec3(pico), smoothstep(1.2, 7., pico) * .75);
  c = mix(c, .55 + .45 * (1. - exp((.55 - c) / .45)), step(.55, c));
  c = pow(c, vec3(1. / 2.2));
  c += (azar(p + fract(uTiempo)) - .5) * .018;
  sale = vec4(c, 1);
}`

interface Lienzo { textura: WebGLTexture; marco: WebGLFramebuffer; ancho: number; alto: number }
interface Programa { programa: WebGLProgram; u: (nombre: string) => WebGLUniformLocation | null }
interface Numero { vao: WebGLVertexArrayObject; buffer: WebGLBuffer; cuantos: number }

export interface Encuadre {
  ancho: number
  alto: number
  nitidez: number
  /** Dónde está la foto dentro de la escena (y hacia abajo). */
  foto: { x: number; y: number; ancho: number; alto: number }
  /** Orilla del río y borde de la vereda, medidos desde arriba. */
  orilla: number
  vereda: number
}

export class LienzoFuegos {
  private e!: Encuadre
  /** Dibuja el procesador: alcanza para una imagen, no para animarla. */
  readonly sinPlaca: boolean
  private escala = 1
  private cantidad = 0
  /** Centro y medio tamaño del número, en fracciones de la escena. */
  private calma: [number, number, number, number] = [9, 9, 1, 1]
  private estelas!: [Lienzo, Lienzo]
  private escena!: Lienzo
  private humo!: Lienzo
  private niveles: Lienzo[] = []
  private numeros: Partial<Record<"viejo" | "nuevo", Numero>> = {}
  private datos = new Float32Array(MAXIMO_CHISPAS * DATOS_POR_CHISPA)
  private vaoEstelas: WebGLVertexArrayObject
  private vaoCabezas: WebGLVertexArrayObject
  private vaoVacio: WebGLVertexArrayObject
  private buffer: WebGLBuffer
  private p: Record<"copiar" | "estela" | "cabeza" | "pelo" | "bajar" | "subir" | "humo" | "revelar", Programa>
  private foto: WebGLTexture
  private mascara: WebGLTexture

  /** `null` si el dispositivo no puede: queda la foto con el número dibujado. */
  static crear(canvas: HTMLCanvasElement, foto: HTMLImageElement, mascara: HTMLImageElement): LienzoFuegos | null {
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, powerPreference: "low-power" })
    if (!gl || !(gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float"))) return null
    try {
      return new LienzoFuegos(gl, foto, mascara)
    } catch {
      return null
    }
  }

  private constructor(private gl: WebGL2RenderingContext, foto: HTMLImageElement, mascara: HTMLImageElement) {
    this.p = {
      copiar: this.armar(PANTALLA, COPIAR),
      estela: this.armar(ESTELA, LINEA),
      cabeza: this.armar(CABEZA, PUNTO),
      pelo: this.armar(PELO, LINEA),
      bajar: this.armar(PANTALLA, BAJAR),
      subir: this.armar(PANTALLA, SUBIR),
      humo: this.armar(PANTALLA, HUMO),
      revelar: this.armar(PANTALLA, REVELAR),
    }
    // Se piden todos juntos y recién acá se espera: así se compilan a la par.
    for (const { programa } of Object.values(this.p)) {
      if (gl.getProgramParameter(programa, gl.LINK_STATUS)) continue
      throw new Error([programa, ...gl.getAttachedShaders(programa)!].map((x) => (x === programa ? gl.getProgramInfoLog(programa) : gl.getShaderInfoLog(x))).join("\n"))
    }
    const info = gl.getExtension("WEBGL_debug_renderer_info")
    this.sinPlaca = /swiftshader|llvmpipe|software|basic render/i.test(String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)))
    this.foto = this.cargar(foto)
    this.mascara = this.cargar(mascara)
    this.buffer = gl.createBuffer()!
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    gl.bufferData(gl.ARRAY_BUFFER, this.datos.byteLength, gl.DYNAMIC_DRAW)
    // El mismo buffer se lee de dos formas: cuatro esquinas por chispa, o un punto.
    this.vaoEstelas = this.leer([4, 4], 1)
    this.vaoCabezas = this.leer([4, 4], 0)
    this.vaoVacio = gl.createVertexArray()!
    gl.blendFunc(gl.ONE, gl.ONE)
  }

  private armar(vertice: string, fragmento: string): Programa {
    const gl = this.gl
    const programa = gl.createProgram()!
    for (const [tipo, fuente] of [[gl.VERTEX_SHADER, vertice], [gl.FRAGMENT_SHADER, fragmento]] as const) {
      const s = gl.createShader(tipo)!
      gl.shaderSource(s, fuente)
      gl.compileShader(s)
      gl.attachShader(programa, s)
    }
    gl.linkProgram(programa)
    const lugares = new Map<string, WebGLUniformLocation | null>()
    return {
      programa,
      u: (nombre) => {
        if (!lugares.has(nombre)) lugares.set(nombre, gl.getUniformLocation(programa, nombre))
        return lugares.get(nombre)!
      },
    }
  }

  private cargar(imagen: HTMLImageElement) {
    const gl = this.gl
    const t = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, imagen)
    // Se ve achicada varias veces: sin mipmaps los ladrillos hierven.
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return t
  }

  /** Cómo leer el buffer recién enlazado: campos seguidos, por esquina o por chispa. */
  private leer(campos: number[], porChispa: 0 | 1) {
    const gl = this.gl
    const vao = gl.createVertexArray()!
    gl.bindVertexArray(vao)
    const paso = campos.reduce((a, b) => a + b) * 4
    campos.reduce((desde, largo, i) => {
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i, largo, gl.FLOAT, false, paso, desde)
      gl.vertexAttribDivisor(i, porChispa)
      return desde + largo * 4
    }, 0)
    gl.bindVertexArray(null)
    return vao
  }

  private lienzo(ancho: number, alto: number): Lienzo {
    const gl = this.gl
    const textura = gl.createTexture()!
    ancho = Math.max(2, Math.round(ancho))
    alto = Math.max(2, Math.round(alto))
    gl.bindTexture(gl.TEXTURE_2D, textura)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, ancho, alto)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    const marco = gl.createFramebuffer()!
    gl.bindFramebuffer(gl.FRAMEBUFFER, marco)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, textura, 0)
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error("sin luz de rango alto")
    gl.clear(gl.COLOR_BUFFER_BIT)
    return { textura, marco, ancho, alto }
  }

  medir(e: Encuadre) {
    const gl = this.gl
    this.e = e
    this.escala = Math.min(e.ancho / 440, e.orilla / 330)
    const w = Math.max(2, Math.round(e.ancho * e.nitidez))
    const h = Math.max(2, Math.round(e.alto * e.nitidez))
    gl.canvas.width = w
    gl.canvas.height = h
    for (const l of [...(this.estelas ?? []), this.escena, this.humo, ...this.niveles]) {
      if (!l) continue
      gl.deleteTexture(l.textura)
      gl.deleteFramebuffer(l.marco)
    }
    this.estelas = [this.lienzo(w, h), this.lienzo(w, h)]
    this.escena = this.lienzo(w, h)
    this.humo = this.lienzo(e.ancho / 3, e.alto / 3)
    this.niveles = [1, 2, 3, 4, 5].map((n) => this.lienzo(w / 2 ** n, h / 2 ** n))
  }

  conNumeros(viejo: Punto[][], nuevo: Punto[][]) {
    const [xs, ys] = [nuevo.flat().map((p) => p.x), nuevo.flat().map((p) => p.y)]
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    const { ancho, alto } = this.e
    this.calma = [(x0 + x1) / 2 / ancho, 1 - (y0 + y1) / 2 / alto, (x1 - x0) / 2 / ancho, (y1 - y0) / 2 / alto]
    for (const [nombre, trazos] of [["viejo", viejo], ["nuevo", nuevo]] as const) {
      const anterior = this.numeros[nombre]
      if (anterior) {
        this.gl.deleteBuffer(anterior.buffer)
        this.gl.deleteVertexArray(anterior.vao)
      }
      this.numeros[nombre] = this.numero(trazos)
    }
  }

  private numero(trazos: Punto[][]): Numero {
    const gl = this.gl
    const azar = azarSembrado(31)
    const e = this.escala
    const pelos: number[] = []
    for (const trazo of trazos) {
      const en = (lugar: number) => {
        const k = lugar * (trazo.length - 1)
        const a = trazo[Math.floor(k)]
        const b = trazo[Math.min(trazo.length - 1, Math.floor(k) + 1)]
        // Pulso de mano: nadie escribe derecho con una bengala.
        const mano = Math.sin(lugar * 19 + trazo[0].x) * 0.7 * e
        return { x: a.x + (b.x - a.x) * (k % 1) + mano, y: a.y + (b.y - a.y) * (k % 1) - mano * 0.6 }
      }
      for (let i = 0; i < 1500; i++) {
        const lugar = azar()
        const p = en(lugar)
        const angulo = azar() * Math.PI * 2
        const largo = Math.min(15, 0.8 - Math.log(1 - azar()) * 3.1) * e
        const arranca = azar() * 1.6 * e
        const [cos, sen] = [Math.cos(angulo), Math.sin(angulo)]
        const suerte = azar()
        pelos.push(p.x + cos * arranca, p.y + sen * arranca, p.x + cos * (arranca + largo), p.y + sen * (arranca + largo) + largo * 0.12, lugar, suerte)
      }
      // El alambre al rojo, en tramitos que se pisan.
      for (let i = 0; i < 150; i++) {
        const [a, b] = [en(i / 151), en((i + 1.5) / 152)]
        for (let k = 0; k < 2; k++) pelos.push(a.x + (azar() - 0.5) * e, a.y + (azar() - 0.5) * e, b.x, b.y, i / 150, azar())
      }
    }
    const buffer = gl.createBuffer()!
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pelos), gl.STATIC_DRAW)
    return { vao: this.leer([4, 2], 1), buffer, cuantos: pelos.length / 6 }
  }

  private pasar(programa: Programa, destino: Lienzo | null, sumar = false) {
    const gl = this.gl
    gl.useProgram(programa.programa)
    gl.bindFramebuffer(gl.FRAMEBUFFER, destino?.marco ?? null)
    gl.viewport(0, 0, destino?.ancho ?? gl.canvas.width, destino?.alto ?? gl.canvas.height)
    if (sumar) gl.enable(gl.BLEND)
    else gl.disable(gl.BLEND)
    return programa.u
  }

  private textura(lugar: number, textura: WebGLTexture, u: WebGLUniformLocation | null) {
    const gl = this.gl
    gl.activeTexture(gl.TEXTURE0 + lugar)
    gl.bindTexture(gl.TEXTURE_2D, textura)
    gl.uniform1i(u, lugar)
  }

  private rellenar() {
    this.gl.bindVertexArray(this.vaoVacio)
    this.gl.drawArrays(this.gl.TRIANGLES, 0, 3)
  }

  dibujar(f: FuegosArtificiales, segundos: number) {
    this.trazar(f, segundos)
    this.revelar(f)
  }

  /** Suma lo que recorrieron las chispas a las estelas, sin mostrarlo. */
  trazar(f: FuegosArtificiales, segundos: number) {
    const gl = this.gl
    const { ancho, alto, nitidez } = this.e
    const cantidad = (this.cantidad = f.volcar(this.datos))
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.datos, 0, cantidad * DATOS_POR_CHISPA)

    // Estelas: lo que había, más frío (el azul se apaga antes que el rojo), y lo nuevo.
    const [antes, ahora] = this.estelas
    this.estelas = [ahora, antes]
    let u = this.pasar(this.p.copiar, ahora)
    this.textura(0, antes.textura, u("uTextura"))
    gl.uniform3f(u("uFactor"), Math.exp(-segundos / 0.27), Math.exp(-segundos / 0.2), Math.exp(-segundos / 0.15))
    gl.uniform4f(u("uCalma"), 9, 9, 1, 1)
    this.rellenar()
    u = this.pasar(this.p.estela, ahora, true)
    gl.uniform2f(u("uTam"), ancho, alto)
    gl.uniform1f(u("uGrosor"), Math.max(0.95 / nitidez, 0.85 * this.escala))
    gl.uniform1f(u("uCuadros"), Math.max(segundos, 1 / 240) * 60 * this.escala)
    gl.uniform1f(u("uFuerza"), 0.75)
    gl.bindVertexArray(this.vaoEstelas)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, cantidad)
  }

  private revelar(f: FuegosArtificiales) {
    const gl = this.gl
    const { ancho, alto, nitidez, foto, orilla, vereda } = this.e

    // Escena: estelas, puntas encendidas y números.
    let u = this.pasar(this.p.copiar, this.escena)
    this.textura(0, this.estelas[0].textura, u("uTextura"))
    gl.uniform3f(u("uFactor"), 1, 1, 1)
    gl.uniform4f(u("uCalma"), ...this.calma)
    this.rellenar()
    u = this.pasar(this.p.cabeza, this.escena, true)
    gl.uniform2f(u("uTam"), ancho, alto)
    gl.uniform1f(u("uPunto"), Math.max(2.4, 3 * this.escala * nitidez))
    gl.uniform1f(u("uFuerza"), 1.7)
    gl.bindVertexArray(this.vaoCabezas)
    gl.drawArrays(gl.POINTS, 0, this.cantidad)
    this.escribir(this.numeros.viejo, f.tiempo, 1, f.brilloViejo * 0.75)
    this.escribir(this.numeros.nuevo, f.tiempo, f.escrito, 0.95)

    // Resplandor: se achica cinco veces y se vuelve a sumar agrandado.
    let previo = this.escena
    for (const nivel of this.niveles) {
      u = this.pasar(this.p.bajar, nivel)
      this.textura(0, previo.textura, u("uTextura"))
      gl.uniform2f(u("uPixel"), 1 / previo.ancho, 1 / previo.alto)
      this.rellenar()
      previo = nivel
    }
    for (let i = this.niveles.length - 1; i > 0; i--) {
      const n = this.niveles[i]
      u = this.pasar(this.p.subir, this.niveles[i - 1], true)
      this.textura(0, n.textura, u("uTextura"))
      gl.uniform2f(u("uPixel"), 1 / n.ancho, 1 / n.alto)
      gl.uniform1f(u("uFuerza"), 0.85)
      this.rellenar()
    }

    // Luces de la escena: las explosiones y, escrito, el propio número.
    const luces = f.luces.map((l) => ({ x: l.x, y: alto - l.y, color: l.color as readonly number[], fuerza: l.fuerza }))
    if (f.escrito > 0) luces.push({ x: ancho / 2, y: alto * 0.78, color: [1, 0.55, 0.2], fuerza: 0.16 * f.escrito })

    u = this.pasar(this.p.humo, this.humo)
    gl.uniform2f(u("uTam"), ancho, alto)
    gl.uniform1f(u("uTiempo"), f.tiempo)
    gl.uniform1f(u("uEscala"), this.escala)
    gl.uniform1i(u("uCuantos"), f.humo.length)
    if (f.humo.length) {
      gl.uniform4fv(u("uHumo"), f.humo.flatMap((h) => [h.x, alto - h.y, h.radio, h.semilla]))
      gl.uniform3fv(u("uColor"), f.humo.flatMap((h) => {
        const densidad = Math.min(1, h.edad * 4) * (1 - h.edad / 4) * 0.7
        const c = [0.006, 0.007, 0.01]
        for (const l of luces) {
          const d = Math.hypot(l.x - h.x, l.y - (alto - h.y)) / (80 * this.escala)
          for (let i = 0; i < 3; i++) c[i] += (l.color[i] * l.fuerza) / (1 + d * d)
        }
        return c.map((v) => v * densidad)
      }))
    }
    this.rellenar()

    u = this.pasar(this.p.revelar, null)
    this.textura(0, this.escena.textura, u("uEscena"))
    this.textura(1, this.niveles[0].textura, u("uBrillo"))
    this.textura(2, this.humo.textura, u("uHumo"))
    this.textura(3, this.foto, u("uFoto"))
    this.textura(4, this.mascara, u("uMascara"))
    this.textura(5, this.niveles[3].textura, u("uVelo"))
    gl.uniform2f(u("uTam"), ancho, alto)
    gl.uniform4f(u("uMarco"), foto.x, alto - foto.y - foto.alto, foto.ancho, foto.alto)
    gl.uniform2f(u("uOrillas"), alto - orilla, alto - vereda)
    gl.uniform1f(u("uTiempo"), f.tiempo)
    gl.uniform1f(u("uEscala"), this.escala)
    gl.uniform1i(u("uLuces"), luces.length)
    if (luces.length) {
      gl.uniform3fv(u("uLuz"), luces.flatMap((l) => [l.x, l.y, l.fuerza]))
      gl.uniform3fv(u("uLuzColor"), luces.flatMap((l) => [...l.color]))
    }
    this.rellenar()
  }

  private escribir(numero: Numero | undefined, tiempo: number, escrito: number, brillo: number) {
    if (!numero || escrito <= 0 || brillo <= 0) return
    const gl = this.gl
    const u = this.pasar(this.p.pelo, this.escena, true)
    gl.uniform2f(u("uTam"), this.e.ancho, this.e.alto)
    gl.uniform1f(u("uGrosor"), Math.max(0.9 / this.e.nitidez, 0.7 * this.escala))
    gl.uniform1f(u("uEscrito"), escrito)
    gl.uniform1f(u("uBrillo"), brillo)
    gl.uniform1f(u("uTiempo"), tiempo)
    gl.uniform1f(u("uFuerza"), 0.55)
    gl.bindVertexArray(numero.vao)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, numero.cuantos)
  }

  /** Los navegadores dejan pocos lienzos a la vez: se devuelve al cerrar. */
  liberar() {
    this.gl.getExtension("WEBGL_lose_context")?.loseContext()
  }
}
