"use client"

import { useState } from "react"
import { toast } from "sonner"
import { Download } from "lucide-react"
import { Button } from "@/components/ui/button"
import { AroCarga } from "@/components/ui/spinner"

interface ExportButtonProps {
  reportType: string
}

export function ExportButton({ reportType }: ExportButtonProps) {
  const [exporting, setExporting] = useState(false)

  const handleExport = async () => {
    setExporting(true)
    try {
      const res = await fetch(`/api/export/reportes?type=${reportType}`)
      if (!res.ok) throw new Error(`export ${res.status}`)

      const url = URL.createObjectURL(await res.blob())
      const a = document.createElement("a")
      a.href = url
      a.download = `reporte-${reportType}-${new Date().toISOString().split("T")[0]}.csv`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
    } catch (err) {
      console.error("Export error:", err)
      toast.error("No se pudo exportar el reporte. Probá de nuevo.")
    } finally {
      setExporting(false)
    }
  }

  return (
    <Button variant="outline" size="sm" disabled={exporting} onClick={handleExport}>
      {exporting ? <AroCarga className="mr-2 h-4 w-4" /> : <Download className="mr-2 h-4 w-4" />}
      Exportar CSV
    </Button>
  )
}
