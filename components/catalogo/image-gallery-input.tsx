"use client"

import { useState } from "react"
import { X, Star, ImagePlus } from "lucide-react"
import { addImage, setCover, removeCover, removeFromGallery, type Gallery } from "@/lib/catalogo/gallery"
import { useZonaArchivos, SOLO_PC } from "@/components/fotos/use-zona-archivos"
import { FotoPicker } from "./foto-picker"
import { AroCarga } from "@/components/ui/spinner"

interface ImageGalleryInputProps {
  cover: string | null
  gallery: string[]
  onChange: (next: Gallery) => void
  /** Sube un archivo y devuelve su URL. Si falla, avisa por su cuenta y rechaza. */
  onUpload: (file: File) => Promise<string>
  uploading?: boolean
}

export function ImageGalleryInput({ cover, gallery, onChange, onUpload, uploading }: ImageGalleryInputProps) {
  const [progreso, setProgreso] = useState<{ actual: number; total: number } | null>(null)
  const ocupado = !!uploading || progreso !== null

  const handleFiles = async (files: File[]) => {
    if (files.length === 0) return
    let next: Gallery = { cover, gallery }
    setProgreso({ actual: 1, total: files.length })
    try {
      for (const [i, file] of files.entries()) {
        setProgreso({ actual: i + 1, total: files.length })
        try {
          const url = await onUpload(file)
          next = addImage(next, url)
          // Se publica cada foto apenas sube: si la siguiente falla, no se pierde.
          onChange(next)
        } catch {
          // onUpload ya mostró el error; se sigue con las demás.
        }
      }
    } finally {
      setProgreso(null)
    }
  }

  const { arrastrando, zonaProps } = useZonaArchivos({ onFiles: handleFiles, deshabilitada: ocupado })

  const items: { url: string; isCover: boolean }[] = [
    ...(cover ? [{ url: cover, isCover: true }] : []),
    ...gallery.map((url) => ({ url, isCover: false })),
  ]

  return (
    <div
      {...zonaProps}
      className={`space-y-3 rounded-lg border border-dashed p-3 transition-colors ${
        arrastrando ? "border-primary bg-primary/5" : "border-border"
      }`}
    >
      {items.length === 0 && !ocupado ? (
        <div className="flex flex-col items-center gap-1 py-3 text-center text-muted-foreground">
          <ImagePlus className="h-8 w-8" aria-hidden="true" />
          <p className="text-sm font-medium text-foreground">Sumá fotos del producto</p>
          <p className="text-xs">Con foto se vende más. La primera es la que se ve en el catálogo.</p>
        </div>
      ) : (
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
          {items.map(({ url, isCover }) => (
            <div key={url} className="relative aspect-square rounded-md overflow-hidden border bg-muted">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url} alt="Imagen del producto" className="w-full h-full object-cover" />
              {isCover ? (
                <span className="absolute top-1 left-1 inline-flex items-center gap-0.5 rounded bg-background/90 px-1.5 py-0.5 text-xs font-medium">
                  <Star className="h-3 w-3 fill-current text-warning" aria-hidden="true" />
                  Portada
                </span>
              ) : (
                // Siempre visible: en el celular no existe el "pasar el mouse".
                <button
                  type="button"
                  aria-label="Hacer portada"
                  title="Usar como foto principal"
                  onClick={() => onChange(setCover({ cover, gallery }, url))}
                  className="absolute top-1 left-1 inline-flex h-7 w-7 items-center justify-center rounded-full bg-background/90 text-muted-foreground shadow-sm hover:text-warning-text"
                >
                  <Star className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                aria-label={isCover ? "Quitar portada" : "Quitar imagen"}
                title="Quitar foto"
                onClick={() => onChange(isCover ? removeCover({ cover, gallery }) : removeFromGallery({ cover, gallery }, url))}
                className="absolute top-1 right-1 inline-flex h-7 w-7 items-center justify-center rounded-full bg-background/90 text-destructive-text shadow-sm"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          ))}
          {ocupado && (
            <div className="aspect-square rounded-md border bg-muted/50 flex flex-col items-center justify-center gap-1 text-muted-foreground" role="status">
              <AroCarga className="h-5 w-5" />
              <span className="text-xs">
                {progreso && progreso.total > 1 ? `Subiendo ${progreso.actual} de ${progreso.total}` : "Subiendo…"}
              </span>
            </div>
          )}
        </div>
      )}

      <FotoPicker multiple onFiles={handleFiles} loading={ocupado} className="justify-center sm:justify-start" />

      <p className="text-xs text-muted-foreground">
        Tocá la estrella para elegir la foto principal.
        <span className={SOLO_PC}> También podés arrastrar las fotos acá o pegarlas con Ctrl+V.</span>
      </p>
    </div>
  )
}
