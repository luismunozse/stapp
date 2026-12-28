/** Nombres de los talleres que entran en una acción en lote. */
export function TalleresElegidos({ orgs }: { orgs: { id: string; nombre: string }[] }) {
  return (
    <ul className="max-h-40 list-disc space-y-0.5 overflow-y-auto pl-5 text-sm">
      {orgs.map((org) => (
        <li key={org.id}>{org.nombre}</li>
      ))}
    </ul>
  )
}
