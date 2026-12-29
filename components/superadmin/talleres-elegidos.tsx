/**
 * Los talleres de una acción en lote: una cantidad sola no deja ver un error.
 * Con la dirección, porque puede haber dos con el mismo nombre.
 */
export function TalleresElegidos({ orgs }: { orgs: { id: string; nombre: string; slug: string }[] }) {
  return (
    <ul className="max-h-40 list-disc space-y-1 overflow-y-auto pl-5 text-sm">
      {orgs.map((org) => (
        <li key={org.id}>
          <span>{org.nombre}</span>
          <span className="block break-all text-xs text-muted-foreground">{`${org.slug}.stapp.com.ar`}</span>
        </li>
      ))}
    </ul>
  )
}
