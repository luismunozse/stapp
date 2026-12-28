"use client"

import { useState } from "react"
import { Camera } from "lucide-react"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"

interface Photo {
  id: string
  url: string
  tipo: string
  descripcion: string | null
  created_at: string
}

interface PhotoGalleryProps {
  photos: {
    INGRESO: Photo[]
    REPARACION: Photo[]
    ENTREGA: Photo[]
  }
}

const tipoLabels: Record<string, string> = {
  INGRESO: "Ingreso",
  DIAGNOSTICO: "Diagnóstico",
  COMPONENTE: "Componente",
  REPARACION: "Reparación",
  ENTREGA: "Entrega",
}

const tipoColors: Record<string, string> = {
  INGRESO: "bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300",
  DIAGNOSTICO: "bg-purple-100 text-purple-700 dark:bg-purple-900 dark:text-purple-300",
  COMPONENTE: "bg-cyan-100 text-cyan-700 dark:bg-cyan-900 dark:text-cyan-300",
  REPARACION: "bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-300",
  ENTREGA: "bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300",
}

function tituloDe(foto: Photo): string {
  return foto.descripcion || tipoLabels[foto.tipo] || "Foto"
}

/** Una foto que se amplía. El botón es de verdad: una <img onClick> no se abre con el teclado. */
function Miniatura({ src, alt, className, onAmpliar }: { src: string; alt: string; className: string; onAmpliar: () => void }) {
  return (
    <button
      type="button"
      onClick={onAmpliar}
      aria-label={`Ampliar foto: ${alt}`}
      className={cn(
        "block w-full overflow-hidden transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
        className
      )}
    >
      <img src={src} alt="" loading="lazy" className="h-full w-full object-cover" />
    </button>
  )
}

export function PhotoGallery({ photos }: PhotoGalleryProps) {
  const [lightboxPhoto, setLightboxPhoto] = useState<Photo | null>(null)
  const allPhotos = [...photos.INGRESO, ...photos.REPARACION, ...photos.ENTREGA]

  if (allPhotos.length === 0) return null

  const hasBeforeAfter = photos.INGRESO.length > 0 && (photos.REPARACION.length > 0 || photos.ENTREGA.length > 0)

  return (
    <div className="space-y-4">
      <h3 className="font-semibold flex items-center gap-2">
        <Camera className="h-5 w-5" />
        Fotos de la reparación
      </h3>

      {/* Before/After comparison if both available */}
      {hasBeforeAfter && (
        <div className="grid grid-cols-2 gap-3">
          <div>
            <span className={cn("text-xs font-medium px-2 py-0.5 rounded", tipoColors.INGRESO)}>
              Antes
            </span>
            <Miniatura
              src={photos.INGRESO[0].url}
              alt="Antes de la reparación"
              className="mt-2 h-48 rounded-lg"
              onAmpliar={() => setLightboxPhoto(photos.INGRESO[0])}
            />
          </div>
          <div>
            <span className={cn("text-xs font-medium px-2 py-0.5 rounded", photos.ENTREGA.length > 0 ? tipoColors.ENTREGA : tipoColors.REPARACION)}>
              Después
            </span>
            {(() => {
              const afterPhoto = photos.ENTREGA[0] || photos.REPARACION[0]
              return (
                <Miniatura
                  src={afterPhoto.url}
                  alt="Después de la reparación"
                  className="mt-2 h-48 rounded-lg"
                  onAmpliar={() => setLightboxPhoto(afterPhoto)}
                />
              )
            })()}
          </div>
        </div>
      )}

      {/* All photos by stage */}
      {(["INGRESO", "REPARACION", "ENTREGA"] as const).map((tipo) => {
        const tipoPhotos = photos[tipo]
        if (tipoPhotos.length === 0) return null

        return (
          <div key={tipo}>
            <span className={cn("text-xs font-medium px-2 py-0.5 rounded", tipoColors[tipo])}>
              {tipoLabels[tipo]}
            </span>
            <div className="grid grid-cols-3 gap-2 mt-2">
              {tipoPhotos.map((photo) => (
                <Miniatura
                  key={photo.id}
                  src={photo.url}
                  alt={photo.descripcion || tipoLabels[tipo]}
                  className="h-24 rounded-md"
                  onAmpliar={() => setLightboxPhoto(photo)}
                />
              ))}
            </div>
          </div>
        )
      })}

      {/* Foto ampliada */}
      <Dialog open={!!lightboxPhoto} onOpenChange={(abierta) => !abierta && setLightboxPhoto(null)}>
        {lightboxPhoto && (
          <DialogContent mobileSheet={false} aria-describedby={undefined} className="max-w-4xl gap-3 p-3">
            <DialogTitle className="pr-10 text-sm leading-6">{tituloDe(lightboxPhoto)}</DialogTitle>
            <img
              src={lightboxPhoto.url}
              alt={tituloDe(lightboxPhoto)}
              className="mx-auto max-h-[calc(100dvh-8rem)] max-w-full rounded-md object-contain"
            />
          </DialogContent>
        )}
      </Dialog>
    </div>
  )
}
