import type { LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { ErrorDeCarga } from "./error-de-carga"
import { PageHeader } from "./page-header"

interface PageShellProps {
  /** Page title — forwarded to PageHeader. Omit when passing a custom `header`. */
  title?: string
  /** Supporting line under the title (inline content only). */
  description?: React.ReactNode
  /** Inline element next to the title (state badge…). */
  titleAddon?: React.ReactNode
  /** Extra line under the description (last update, active branch…). */
  meta?: React.ReactNode
  /** Right-aligned action slot in the header. */
  actions?: React.ReactNode
  /** Optional leading icon chip in the header. */
  icon?: LucideIcon
  /** When set, the header shows a ghost back button (←) linking here. */
  backHref?: string
  /** Accessible label for the back button. Defaults to "Volver". */
  backLabel?: string
  /** Escape hatch: render a fully custom header instead of the title/description props. */
  header?: React.ReactNode
  /**
   * Lectura de la que depende la página. Con `error` avisa y deja reintentar; sin datos
   * anteriores (`conDatos` en false) no muestra el contenido, que se vería como "no hay nada".
   */
  carga?: { que: string; error: unknown; conDatos: boolean; onReintentar: () => void }
  children: React.ReactNode
  className?: string
}

/**
 * Page-level wrapper that standardizes vertical rhythm and the header.
 * The dashboard layout (SidebarMain) already supplies page padding, so this
 * only owns the vertical stack (`space-y-4`, `space-y-6` on desktop) + a consistent PageHeader.
 *
 *   <PageShell title="Órdenes de Servicio" description="…" actions={<Button…/>}>
 *     <OrdenesList />
 *   </PageShell>
 */
export function PageShell({
  title,
  description,
  titleAddon,
  meta,
  actions,
  icon,
  backHref,
  backLabel,
  header,
  carga,
  children,
  className,
}: PageShellProps) {
  return (
    <div className={cn("space-y-4 lg:space-y-6", className)}>
      {header ??
        (title && (
          <PageHeader
            title={title}
            description={description}
            titleAddon={titleAddon}
            meta={meta}
            actions={actions}
            icon={icon}
            backHref={backHref}
            backLabel={backLabel}
          />
        ))}
      {carga?.error ? (
        <ErrorDeCarga que={carga.que} error={carga.error} conDatos={carga.conDatos} onReintentar={carga.onReintentar} />
      ) : null}
      {carga?.error && !carga.conDatos ? null : children}
    </div>
  )
}
