"use client"

import { useState } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Play, CheckCircle2, XCircle, Timer } from "lucide-react"
import { toast } from "sonner"
import { CRON_JOBS, type CronJobDefinition } from "@/lib/cron-config"
import { AroCarga } from "@/components/ui/spinner"

type CronStatus = "idle" | "running" | "success" | "error"

const MANUALES = CRON_JOBS.filter((job) => !job.soloAutomatica)

export function CronPanel() {
  const [statuses, setStatuses] = useState<Record<string, CronStatus>>({})
  const [results, setResults] = useState<Record<string, string>>({})
  const [runningAll, setRunningAll] = useState(false)
  const [confirmRunAll, setConfirmRunAll] = useState(false)
  const [porConfirmar, setPorConfirmar] = useState<CronJobDefinition | null>(null)

  /** true si la tarea terminó bien. En "Ejecutar todos" avisa el resumen, no cada una. */
  const runCron = async (job: CronJobDefinition, avisar = true): Promise<boolean> => {
    setStatuses(s => ({ ...s, [job.id]: "running" }))
    setResults(r => ({ ...r, [job.id]: "" }))

    try {
      const res = await fetch("/api/superadmin/run-cron", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: job.path }),
      })
      const data = await res.json()

      if (res.ok && (data.success !== false)) {
        setStatuses(s => ({ ...s, [job.id]: "success" }))
        // Build result summary
        const summary = Object.entries(data)
          .filter(([k]) => !["success", "timestamp"].includes(k))
          .map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`)
          .join(", ")
        setResults(r => ({ ...r, [job.id]: summary || "OK" }))
        if (avisar) toast.success(`${job.name} ejecutado`)
        return true
      } else {
        setStatuses(s => ({ ...s, [job.id]: "error" }))
        setResults(r => ({ ...r, [job.id]: data.error || "Error" }))
        if (avisar) toast.error(`${job.name}: ${data.error || "Error"}`)
      }
    } catch (err) {
      setStatuses(s => ({ ...s, [job.id]: "error" }))
      setResults(r => ({ ...r, [job.id]: "Error de conexión" }))
      if (avisar) toast.error(`${job.name}: Error de conexión`)
    }
    return false
  }

  const runAll = async () => {
    setRunningAll(true)
    const fallaron: string[] = []
    for (const job of MANUALES) {
      if (!(await runCron(job, false))) fallaron.push(job.name)
    }
    setRunningAll(false)
    if (fallaron.length === 0) toast.success("Todas las tareas terminaron bien")
    else toast.error(`Fallaron ${fallaron.length} de ${MANUALES.length} tareas`, { description: fallaron.join(", ") })
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="text-lg flex items-center gap-2">
            <Timer className="h-5 w-5" />
            Tareas programadas (Crons)
          </CardTitle>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setConfirmRunAll(true)}
            disabled={runningAll}
          >
            {runningAll ? (
              <AroCarga className="h-3.5 w-3.5 mr-1.5" />
            ) : (
              <Play className="h-3.5 w-3.5 mr-1.5" />
            )}
            Ejecutar todos
          </Button>
          <ConfirmDialog
            open={confirmRunAll}
            onOpenChange={setConfirmRunAll}
            title="Ejecutar todos los crons"
            description={`Corren ${MANUALES.length} tareas, una atrás de otra, y puede tardar varios minutos. Algunas les escriben a los talleres y a sus clientes, aunque allá no sea horario de avisos.`}
            onConfirm={() => {
              setConfirmRunAll(false)
              runAll()
            }}
            confirmText="Ejecutar todos"
          />
          <ConfirmDialog
            open={!!porConfirmar}
            onOpenChange={(open) => !open && setPorConfirmar(null)}
            title={`Ejecutar ${porConfirmar?.name ?? ""}`}
            description={`Esta tarea les escribe a ${porConfirmar?.leEscribeA ?? ""}. Los mensajes salen ahora.`}
            onConfirm={() => {
              const job = porConfirmar
              setPorConfirmar(null)
              if (job) runCron(job)
            }}
            confirmText="Ejecutar"
          />
        </div>
      </CardHeader>
      <CardContent>
        <div className="space-y-2">
          {CRON_JOBS.map((job) => {
            const status = statuses[job.id] || "idle"
            const result = results[job.id]

            return (
              <div
                key={job.id}
                className="flex items-center justify-between py-2.5 px-3 border rounded-lg hover:bg-muted/50 transition-colors"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-sm">{job.name}</span>
                    <Badge variant="outline" className="text-xs font-mono">
                      {job.schedule}
                    </Badge>
                    {status === "success" && (
                      <CheckCircle2 className="h-3.5 w-3.5 text-success-text flex-shrink-0" />
                    )}
                    {status === "error" && (
                      <XCircle className="h-3.5 w-3.5 text-destructive-text flex-shrink-0" />
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5">{job.description}</p>
                  {result && (
                    <p className={`text-xs mt-0.5 truncate ${status === "error" ? "text-destructive-text" : "text-success-text"}`}>
                      {result}
                    </p>
                  )}
                </div>
                {job.soloAutomatica ? (
                  <span className="flex-shrink-0 text-xs text-muted-foreground">Solo automática</span>
                ) : (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-8 w-8 flex-shrink-0"
                    onClick={() => (job.leEscribeA ? setPorConfirmar(job) : runCron(job))}
                    disabled={status === "running"}
                    title={`Ejecutar ${job.name}`}
                  >
                    {status === "running" ? (
                      <AroCarga className="h-3.5 w-3.5" />
                    ) : (
                      <Play className="h-3.5 w-3.5" />
                    )}
                  </Button>
                )}
              </div>
            )
          })}
        </div>
      </CardContent>
    </Card>
  )
}
