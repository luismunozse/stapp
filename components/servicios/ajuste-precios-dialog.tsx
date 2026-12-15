"use client";

import { useMemo, useState } from "react";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PrecioEnMoneda } from "@/components/moneda/precio-en-moneda";
import { useMoneda } from "@/hooks/use-moneda";
import { decimalesDe } from "@/lib/currency/convert";
import type { MonedaCatalogo } from "@/lib/currency/catalogo";
import {
  calcularAjuste,
  PORCENTAJE_MAX,
  PORCENTAJE_MIN,
  REDONDEOS_AJUSTE,
  type RedondeoAjuste,
} from "@/lib/servicios/ajuste-precios";

export interface ServicioAjustable {
  id: string;
  nombre: string;
  precio: number;
  moneda: MonedaCatalogo;
  /** Variantes de precio (448): se ajustan junto con el precio base. */
  variantes?: { nombre: string; precio: number }[];
}

interface AjustePreciosDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Servicios a ajustar: los que muestra la lista con los filtros actuales. */
  servicios: ServicioAjustable[];
  /** Se llama tras aplicar, con el resumen del servidor, para refrescar la lista. */
  onAplicado: (resumen: {
    actualizados: number;
    fallidos: number;
    sinCambios: number;
  }) => void | Promise<void>;
}

const ETIQUETA_REDONDEO: Record<RedondeoAjuste, string> = {
  0: "Sin redondear",
  1: "Al entero",
  10: "A múltiplos de 10",
  100: "A múltiplos de 100",
  1000: "A múltiplos de 1.000",
};

export function AjustePreciosDialog({
  open,
  onOpenChange,
  servicios,
  onAplicado,
}: AjustePreciosDialogProps) {
  const [aplicando, setAplicando] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(o) => !aplicando && onOpenChange(o)}>
      <DialogContent className="sm:max-w-lg">
        {/* DialogContent se desmonta al cerrar: cada apertura arranca con el formulario limpio,
            porque un porcentaje viejo aplicado por error sería caro. */}
        <ContenidoAjuste
          servicios={servicios}
          aplicando={aplicando}
          setAplicando={setAplicando}
          onCerrar={() => onOpenChange(false)}
          onAplicado={onAplicado}
        />
      </DialogContent>
    </Dialog>
  );
}

interface ContenidoAjusteProps {
  servicios: ServicioAjustable[];
  aplicando: boolean;
  setAplicando: (v: boolean) => void;
  onCerrar: () => void;
  onAplicado: AjustePreciosDialogProps["onAplicado"];
}

function ContenidoAjuste({
  servicios,
  aplicando,
  setAplicando,
  onCerrar,
  onAplicado,
}: ContenidoAjusteProps) {
  const { config: configMoneda } = useMoneda();
  const redondeoOrg = configMoneda?.redondeoConversion ?? 0;
  const redondeoInicial: RedondeoAjuste = (
    REDONDEOS_AJUSTE as readonly number[]
  ).includes(redondeoOrg)
    ? (redondeoOrg as RedondeoAjuste)
    : 0;

  const [porcentajeDraft, setPorcentajeDraft] = useState("");
  const [redondeo, setRedondeo] = useState<RedondeoAjuste>(redondeoInicial);
  const [error, setError] = useState<string | null>(null);

  const porcentaje = Number(porcentajeDraft.replace(",", "."));
  const porcentajeValido =
    porcentajeDraft.trim() !== "" &&
    Number.isFinite(porcentaje) &&
    porcentaje !== 0 &&
    porcentaje >= PORCENTAJE_MIN &&
    porcentaje <= PORCENTAJE_MAX;

  const cambios = useMemo(() => {
    if (!porcentajeValido) return [];
    return calcularAjuste(servicios, porcentaje, {
      redondeo,
      decimalesLocal: decimalesDe(configMoneda?.monedaLocal),
    });
  }, [
    servicios,
    porcentaje,
    porcentajeValido,
    redondeo,
    configMoneda?.monedaLocal,
  ]);

  const porId = useMemo(
    () => new Map(servicios.map((s) => [s.id, s])),
    [servicios],
  );
  const hayDivisa = servicios.some((s) => s.moneda !== null);

  const aplicar = async () => {
    if (cambios.length === 0) return;
    setAplicando(true);
    setError(null);
    try {
      const res = await fetch("/api/servicios/ajuste-precios", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ids: cambios.map((c) => c.id),
          porcentaje,
          redondeo,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "No se pudieron ajustar los precios");
        return;
      }
      setAplicando(false);
      onCerrar();
      await onAplicado(data);
    } catch {
      setError("No se pudieron ajustar los precios");
    } finally {
      setAplicando(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Ajustar precios</DialogTitle>
        <DialogDescription>
          Se aplica a los {servicios.length}{" "}
          {servicios.length === 1 ? "servicio" : "servicios"} que ves en la
          lista con los filtros actuales. Usá un número negativo para bajar
          precios.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor="ajuste-porcentaje" className="text-xs">
            Porcentaje
          </Label>
          <div className="relative">
            <Input
              id="ajuste-porcentaje"
              inputMode="decimal"
              placeholder="Ej: 10 o -5"
              value={porcentajeDraft}
              onChange={(e) => setPorcentajeDraft(e.target.value)}
              className="pr-7"
              autoFocus
            />
            <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
              %
            </span>
          </div>
          {porcentajeDraft.trim() !== "" && !porcentajeValido && (
            <p className="text-xs text-destructive-text mt-1">
              Ingresá un porcentaje distinto de 0, entre {PORCENTAJE_MIN}% y{" "}
              {PORCENTAJE_MAX}%.
            </p>
          )}
        </div>
        <div>
          <Label className="text-xs">Redondeo</Label>
          <Select
            value={String(redondeo)}
            onValueChange={(v) => setRedondeo(Number(v) as RedondeoAjuste)}
          >
            <SelectTrigger aria-label="Redondeo">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {REDONDEOS_AJUSTE.map((r) => (
                <SelectItem key={r} value={String(r)}>
                  {ETIQUETA_REDONDEO[r]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {hayDivisa && (
            <p className="text-xs text-muted-foreground mt-1">
              Los precios en {configMoneda?.monedaExtranjera ?? "divisa"} no se
              redondean.
            </p>
          )}
        </div>
      </div>

      {porcentajeValido && (
        <div className="space-y-1">
          <p className="text-sm font-medium">
            {cambios.length === 0
              ? "Ningún precio cambia con este ajuste."
              : `Cambian ${cambios.length} ${cambios.length === 1 ? "precio" : "precios"}`}
          </p>
          {cambios.length > 0 && (
            <div className="max-h-64 overflow-y-auto rounded-md border divide-y text-sm">
              {cambios.map((c) => {
                const s = porId.get(c.id);
                return (
                  <div
                    key={c.id}
                    className="flex items-center justify-between gap-3 px-3 py-1.5"
                  >
                    <span className="truncate">
                      {s?.nombre}
                      {c.variantesCambiadas ? (
                        <span className="text-xs text-muted-foreground">
                          {` y ${c.variantesCambiadas} ${c.variantesCambiadas === 1 ? "variante" : "variantes"}`}
                        </span>
                      ) : null}
                    </span>
                    <span className="flex items-center gap-1.5 whitespace-nowrap tabular-nums">
                      <span className="text-muted-foreground line-through">
                        <PrecioEnMoneda
                          monto={c.antes}
                          moneda={s?.moneda ?? null}
                        />
                      </span>
                      <ArrowRight className="h-3 w-3 text-muted-foreground" />
                      <span className="font-medium">
                        <PrecioEnMoneda
                          monto={c.despues}
                          moneda={s?.moneda ?? null}
                        />
                      </span>
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {error && <p className="text-sm text-destructive-text">{error}</p>}

      <DialogFooter>
        <Button variant="ghost" onClick={onCerrar} disabled={aplicando}>
          Cancelar
        </Button>
        <Button onClick={aplicar} disabled={aplicando || cambios.length === 0}>
          {aplicando
            ? "Aplicando…"
            : `Aplicar a ${cambios.length} ${cambios.length === 1 ? "servicio" : "servicios"}`}
        </Button>
      </DialogFooter>
    </>
  );
}
