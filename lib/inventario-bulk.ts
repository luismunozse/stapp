/**
 * Tope de ids por pedido a PATCH /api/inventario/bulk.
 *
 * PostgREST devuelve como máximo 1000 filas por consulta, sin error: con más
 * ids el chequeo de pertenencia a la organización lee de menos y la acción se
 * rechaza (o se aplica a medias) sin explicación. Quien tenga más ids los manda
 * en tandas de este tamaño.
 */
export const MAX_IDS_ACCION_MASIVA = 1000
