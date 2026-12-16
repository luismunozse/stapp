import { Suspense } from "react"
import { CatalogoAdmin } from "@/components/catalogo/catalogo-admin"
import CatalogoLoading from "./loading"

export const metadata = {
  title: "Catálogo público — STApp",
  description: "Gestioná el catálogo de productos y servicios que compartís con tus clientes",
}

// CatalogoAdmin lee ?tab=pedidos&pedido= con useSearchParams: sin Suspense el
// prerender de la página falla.
export default function CatalogoPage() {
  return (
    <Suspense fallback={<CatalogoLoading />}>
      <CatalogoAdmin />
    </Suspense>
  )
}
