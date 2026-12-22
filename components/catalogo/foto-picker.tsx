"use client"

import { useEffect, useRef, useState } from "react"
import { Camera, ImagePlus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { isNativePlatform } from "@/lib/capacitor"
import { dataUrlAFile } from "@/lib/catalogo/upload-imagen"
import { AroCarga } from "@/components/ui/spinner"

interface FotoPickerProps {
  /** Recibe las fotos elegidas o recién sacadas. */
  onFiles: (files: File[]) => void
  multiple?: boolean
  disabled?: boolean
  loading?: boolean
  size?: "sm" | "default"
  /** Texto del botón de galería. Por defecto "Elegir foto" / "Elegir fotos". */
  labelElegir?: string
  className?: string
}

/** true en celulares y tablets (o dentro de la app): ahí tiene sentido ofrecer la cámara. */
function useTieneCamara(): boolean {
  const [tiene, setTiene] = useState(false)
  useEffect(() => {
    const tactil = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches
    setTiene(tactil || isNativePlatform())
  }, [])
  return tiene
}

/**
 * Botones "Tomar foto" y "Elegir foto" para el catálogo.
 *
 * Dentro de la app Android un <input type="file"> sin `capture` solo abre el
 * selector de archivos (nunca la cámara), así que ahí se usa la cámara nativa.
 * En el navegador del celular alcanza con el input con `capture`.
 */
export function FotoPicker({
  onFiles, multiple = false, disabled = false, loading = false, size = "sm", labelElegir, className,
}: FotoPickerProps) {
  const galeriaRef = useRef<HTMLInputElement>(null)
  const camaraRef = useRef<HTMLInputElement>(null)
  const tieneCamara = useTieneCamara()
  const bloqueado = disabled || loading

  const tomarNativa = async () => {
    try {
      const { Camera: CapCamera, CameraResultType, CameraSource } = await import("@capacitor/camera")
      const image = await CapCamera.getPhoto({
        quality: 85,
        allowEditing: false,
        resultType: CameraResultType.DataUrl,
        source: CameraSource.Camera,
      })
      if (image.dataUrl) onFiles([await dataUrlAFile(image.dataUrl, `foto-${Date.now()}.jpg`)])
    } catch (error) {
      // El usuario canceló o negó el permiso: no hay nada que subir.
      console.error("Cámara nativa:", error)
    }
  }

  const onInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    // Permite volver a elegir el mismo archivo.
    e.target.value = ""
    if (files.length > 0) onFiles(files)
  }

  return (
    <div className={`flex flex-wrap gap-2 ${className ?? ""}`}>
      <input
        ref={galeriaRef}
        type="file"
        accept="image/*"
        multiple={multiple}
        className="hidden"
        onChange={onInput}
        data-testid="foto-picker-galeria"
      />
      <input
        ref={camaraRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={onInput}
        data-testid="foto-picker-camara"
      />
      {tieneCamara && (
        <Button
          type="button"
          size={size}
          disabled={bloqueado}
          className="gap-1.5"
          onClick={() => (isNativePlatform() ? tomarNativa() : camaraRef.current?.click())}
        >
          <Camera className="h-4 w-4" />
          Tomar foto
        </Button>
      )}
      <Button
        type="button"
        variant="outline"
        size={size}
        disabled={bloqueado}
        className="gap-1.5"
        onClick={() => galeriaRef.current?.click()}
      >
        {loading ? <AroCarga className="h-4 w-4" /> : <ImagePlus className="h-4 w-4" />}
        {loading ? "Subiendo…" : labelElegir ?? (multiple ? "Elegir fotos" : "Elegir foto")}
      </Button>
    </div>
  )
}
