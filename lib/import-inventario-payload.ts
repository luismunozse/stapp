import { resolveTipoDispositivo, type TipoImportable } from "@/lib/csv-validator"

export function buildInventarioPayload(
  d: any,
  codigo: string,
  organizationId: string,
  tipos: TipoImportable[] = [],
) {
  return {
    codigo,
    nombre: d.nombre,
    descripcion: d.descripcion || null,
    categoria: d.categoria || 'GENERAL',
    tipo_dispositivo: resolveTipoDispositivo(d.tipoDispositivo, tipos),
    stock: d.stock,
    precio_compra: d.precioCompra ?? 0,
    precio_venta: d.precioVenta,
    proveedor: d.proveedor || d.marca || null,
    moneda: null,
    organization_id: organizationId,
  }
}
