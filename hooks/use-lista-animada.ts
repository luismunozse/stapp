import { useLayoutEffect, useRef, type RefObject } from "react"

/** Con más altas o bajas que esto es otro filtro u otra página: no se anima. */
const MAX_CAMBIOS = 3
const FANTASMA = "data-fila-saliente"

const animable = (el: Element) =>
  typeof el.animate === "function" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches

/**
 * Anima las altas y bajas sueltas de una lista: lo nuevo entra suave y lo que se
 * borró se desvanece en su lugar. No anima la carga inicial ni un cambio de
 * filtro o página que renueva casi todo.
 *
 * Los primeros hijos del contenedor deben ser las filas, en el orden de `ids`;
 * los que lleven `data-fila-extra` (detalle desplegado) no cuentan.
 */
export function useListaAnimada(ref: RefObject<HTMLElement | null>, ids: string[]) {
  const anterior = useRef(new Map<string, Element>())

  useLayoutEffect(() => {
    const contenedor = ref.current
    const filas = contenedor
      ? [...contenedor.children].filter((el) => !el.hasAttribute(FANTASMA) && !el.hasAttribute("data-fila-extra"))
      : []
    const previas = anterior.current
    const actuales = new Map<string, Element>()
    if (filas.length >= ids.length) ids.forEach((id, i) => actuales.set(id, filas[i]))
    anterior.current = actuales
    if (!contenedor || !animable(contenedor)) return

    const orden = [...previas.keys()]
    const bajas = orden.filter((id) => !actuales.has(id))
    const altas = [...actuales.keys()].filter((id) => !previas.has(id))
    const quedaAlguna = bajas.length < previas.size
    if (!quedaAlguna || bajas.length > MAX_CAMBIOS || altas.length > MAX_CAMBIOS) return

    for (const id of altas) {
      actuales.get(id)!.animate(
        [{ opacity: 0, transform: "translateY(-8px)" }, { opacity: 1, transform: "none" }],
        { duration: 240, easing: "ease-out" },
      )
    }

    for (const id of bajas) {
      // React ya sacó la fila: se muestra una copia que no se puede tocar.
      const copia = previas.get(id)!.cloneNode(true) as HTMLElement
      copia.setAttribute(FANTASMA, "")
      copia.setAttribute("aria-hidden", "true")
      copia.setAttribute("inert", "")
      copia.removeAttribute("id")
      copia.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"))
      const siguiente = orden.slice(orden.indexOf(id) + 1).find((x) => actuales.has(x))
      const ultima = filas[ids.length - 1]
      contenedor.insertBefore(copia, siguiente ? actuales.get(siguiente)! : (ultima?.nextSibling ?? null))
      const salida = copia.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, easing: "ease-out", fill: "forwards" })
      salida.onfinish = salida.oncancel = () => copia.remove()
    }
  })
}
