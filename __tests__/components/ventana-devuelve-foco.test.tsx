import { describe, it, expect } from "vitest"
import { useState } from "react"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { ResponsiveDialog, ResponsiveDialogContent } from "@/components/ui/responsive-dialog"
import { Sheet, SheetContent } from "@/components/ui/sheet"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

const Texto = () => (
  <>
    <DialogTitle>Ventana</DialogTitle>
    <DialogDescription>Detalle</DialogDescription>
  </>
)

/** Las ventanas de la app se abren con estado, no con <DialogTrigger>. */
function Pantalla({ tipo }: { tipo: "dialog" | "responsive" | "sheet" }) {
  const [abierta, setAbierta] = useState(false)
  return (
    <>
      <button onClick={() => setAbierta(true)}>Abrir</button>
      {tipo === "dialog" && (
        <Dialog open={abierta} onOpenChange={setAbierta}><DialogContent><Texto /></DialogContent></Dialog>
      )}
      {tipo === "responsive" && (
        <ResponsiveDialog open={abierta} onOpenChange={setAbierta}>
          <ResponsiveDialogContent><Texto /></ResponsiveDialogContent>
        </ResponsiveDialog>
      )}
      {tipo === "sheet" && (
        <Sheet open={abierta} onOpenChange={setAbierta}><SheetContent><Texto /></SheetContent></Sheet>
      )}
    </>
  )
}

async function abrirYCerrar(boton: HTMLElement) {
  boton.focus()
  fireEvent.click(boton)
  const ventana = await screen.findByRole("dialog", { name: "Ventana" })
  await waitFor(() => expect(ventana).toContainElement(document.activeElement as HTMLElement))
  fireEvent.keyDown(document.activeElement!, { key: "Escape" })
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Ventana" })).not.toBeInTheDocument())
}

describe("al cerrar una ventana, el foco vuelve a lo que la abrió", () => {
  it.each(["dialog", "responsive", "sheet"] as const)("%s", async (tipo) => {
    render(<Pantalla tipo={tipo} />)
    const boton = screen.getByRole("button", { name: "Abrir" })
    await abrirYCerrar(boton)
    await waitFor(() => expect(boton).toHaveFocus())
  })

  it("si se abrió desde una opción de un menú, vuelve al botón del menú", async () => {
    function ConMenu() {
      const [abierta, setAbierta] = useState(false)
      const [menu, setMenu] = useState(true)
      return (
        <>
          {/* Como en la app, el menú sigue en pantalla mientras se anima el cierre. */}
          <style>{`.menu[data-state="closed"] { animation-name: salida }`}</style>
          <Popover open={menu} onOpenChange={setMenu}>
            <PopoverTrigger>Más</PopoverTrigger>
            <PopoverContent className="menu">
              <button onClick={() => { setMenu(false); setAbierta(true) }}>Importar</button>
            </PopoverContent>
          </Popover>
          <Dialog open={abierta} onOpenChange={setAbierta}><DialogContent><Texto /></DialogContent></Dialog>
        </>
      )
    }
    render(<ConMenu />)
    const opcion = await screen.findByRole("button", { name: "Importar" })
    const menu = opcion.parentElement!
    opcion.focus()
    fireEvent.click(opcion)
    await screen.findByRole("dialog", { name: "Ventana" })
    expect(menu).toBeInTheDocument()
    fireEvent(menu, Object.assign(new Event("animationend", { bubbles: true }), { animationName: "salida" }))
    await waitFor(() => expect(menu).not.toBeInTheDocument())
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Ventana" })).not.toBeInTheDocument())
    await waitFor(() => expect(screen.getByRole("button", { name: "Más" })).toHaveFocus())
  })

  it("si la ventana pide otro destino, se respeta", async () => {
    function Propia() {
      const [abierta, setAbierta] = useState(false)
      return (
        <>
          <button onClick={() => setAbierta(true)}>Abrir</button>
          <input aria-label="Buscador" />
          <Dialog open={abierta} onOpenChange={setAbierta}>
            <DialogContent onCloseAutoFocus={(e) => { e.preventDefault(); screen.getByLabelText("Buscador").focus() }}>
              <Texto />
            </DialogContent>
          </Dialog>
        </>
      )
    }
    render(<Propia />)
    await abrirYCerrar(screen.getByRole("button", { name: "Abrir" }))
    await waitFor(() => expect(screen.getByLabelText("Buscador")).toHaveFocus())
  })
})
