/**
 * Lugar de los avisos de suscripción, arriba del contenido.
 *
 * En computadora hay una barra fija arriba a la derecha (Navbar) cuyo ancho
 * cambia con el plan, el asistente y las sucursales, y en pantallas chicas
 * ocupa casi todo el renglón. Por eso los avisos van debajo y no al costado: este
 * espacio, más el margen de SidebarMain, libra el alto de la barra. Sin avisos no
 * ocupa lugar.
 */
export function AvisosBajoLaBarra({ children }: { children: React.ReactNode }) {
  return <div className="lg:pb-4 lg:pt-9 lg:empty:p-0">{children}</div>
}
