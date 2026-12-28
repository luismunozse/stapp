/** Nombre del archivo según Content-Disposition (trae la fecha); si no viene, `porDefecto`. */
export function nombreDeDescarga(res: Response, porDefecto: string): string {
  const match = /filename="?([^";]+)"?/i.exec(res.headers.get("Content-Disposition") ?? "")
  return match?.[1]?.trim() || porDefecto
}
