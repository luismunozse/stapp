/**
 * Lugar del aviso general y de los de suscripción, arriba del contenido.
 *
 * En computadora hay una barra fija arriba a la derecha (Navbar) cuyo ancho
 * cambia con el plan, el asistente y las sucursales, y en pantallas chicas
 * ocupa casi todo el renglón. Por eso los avisos van debajo y no al costado: el
 * margen de SidebarMain (`lg:pt-10` más su relleno) ya libra el alto de la barra.
 * Sin avisos no ocupa lugar.
 */
export function AvisosBajoLaBarra({ children }: { children: React.ReactNode }) {
  return (
    // En el celular, el margen va en cada aviso y no acá: los fijos no ocupan lugar.
    <div className="flex flex-col max-lg:[&>:not(.fixed)]:mb-3 lg:gap-2 lg:pb-4 lg:empty:p-0">
      {children}
    </div>
  )
}
