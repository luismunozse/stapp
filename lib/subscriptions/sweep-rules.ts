/**
 * Las reglas del barrido diario de suscripciones, puras y testeables.
 *
 * Viven fuera del cron porque son decisiones sobre plata: bloquear a un taller
 * que si esta pagando, o regalarle el plan a uno que no. Adentro de la ruta no
 * se pueden probar sin levantar medio Supabase.
 */

/**
 * MercadoPago reintenta un cobro rechazado durante 10 dias, con un maximo de 4
 * intentos. Los 2 dias extra son margen para que llegue el webhook.
 *
 * NO se espera la cancelacion que reporta MercadoPago: recien cancela tras 3
 * cuotas rechazadas, que son unos tres meses de servicio regalado.
 */
export const DIAS_GRACIA_PREAPPROVAL = 12

const MS_POR_DIA = 24 * 60 * 60 * 1000

function diasDesde(iso: string, ahora: Date): number {
  return (ahora.getTime() - new Date(iso).getTime()) / MS_POR_DIA
}

/**
 * Una adhesion al debito automatico cuyo primer cobro nunca llego.
 *
 * Queda ACTIVE con current_period_end en NULL, y el cron filtra los NULL: sin
 * esta regla no la barre nadie y la organizacion se queda con el plan pago para
 * siempre sin haber pagado nunca. Es la misma familia del bug de la migracion
 * 304: una regla que se aplica por fecha, sobre una fila donde la fecha no
 * existe.
 */
export function esAdhesionSinCobro(input: {
  tienePreapproval: boolean
  currentPeriodEnd: string | null
  /**
   * Desde cuándo corre la gracia: el momento en que se autorizó la adhesión
   * vigente (subscriptions.mercadopago_preapproval_at). En filas anteriores a
   * esa columna, la creación de la suscripción.
   */
  adhesionDesde: string
  /**
   * Pagos exitosos desde `adhesionDesde`. Un pago viejo (de un plan anterior,
   * de otra adhesión) no prueba que esta adhesión haya cobrado.
   */
  pagosExitosos: number
  ahora: Date
}): boolean {
  if (!input.tienePreapproval) return false
  if (input.currentPeriodEnd !== null) return false
  if (input.pagosExitosos > 0) return false

  return diasDesde(input.adhesionDesde, input.ahora) > DIAS_GRACIA_PREAPPROVAL
}

/** Desde cuándo se mide una adhesión: su autorización, o la creación de la fila si es vieja. */
export function inicioAdhesion(sub: {
  mercadopago_preapproval_at?: string | null
  created_at: string
}): string {
  return sub.mercadopago_preapproval_at ?? sub.created_at
}

/**
 * Creem cobra la renovacion sobre la fecha de fin del periodo y avisa por
 * webhook: entre una cosa y la otra pasan minutos u horas, y si la tarjeta
 * rebota reintenta unos dias. Sin margen, el taller que paga queda bloqueado
 * en esa ventana.
 */
export const DIAS_GRACIA_CREEM = 3

/**
 * Con pago único renueva el taller, y a la mayoría solo se le pasa la fecha: de
 * 40 bloqueos en seis meses, 28 pagaron dentro de los 3 días. En ese margen
 * sigue con el plan completo; después pasa a Free (ver baja-a-free).
 */
export const DIAS_GRACIA_PAGO_UNICO = 3

/** Pagó por MercadoPago sin adherirse al débito: nadie le va a cobrar solo. */
export function esPagoUnico(input: {
  paymentProvider: string | null | undefined
  tienePreapproval: boolean
}): boolean {
  return input.paymentProvider === "MERCADOPAGO" && !input.tienePreapproval
}

/**
 * Si a una suscripcion con la fecha vencida se le termino el margen. Lo que
 * sigue depende del medio de pago: PAST_DUE (hay un cobro que fallo) o el plan
 * Free (pago unico: nadie intento cobrarle).
 *
 * Con pago manual la fecha vencida significa exactamente eso: no pago. Con
 * debito automatico no, porque MercadoPago puede estar reintentando un cobro
 * que va a prosperar — y el 80% de los pagos salen de saldo, asi que el rebote
 * no es la excepcion. Bloquear ahi es cortarle el sistema a alguien que si te
 * va a pagar.
 */
export function venceLaGracia(input: {
  tienePreapproval: boolean
  currentPeriodEnd: string | null
  ahora: Date
  /** payment_provider de la suscripcion. Sin adhesion, define los dias de margen. */
  proveedor?: string | null
}): boolean {
  if (input.currentPeriodEnd === null) return false

  const diasGracia = input.tienePreapproval
    ? DIAS_GRACIA_PREAPPROVAL
    : input.proveedor === "CREEM"
      ? DIAS_GRACIA_CREEM
      : esPagoUnico({ paymentProvider: input.proveedor, tienePreapproval: false })
        ? DIAS_GRACIA_PAGO_UNICO
        : 0
  if (diasGracia === 0) return true

  return diasDesde(input.currentPeriodEnd, input.ahora) > diasGracia
}

/**
 * Si una suscripcion paga (ACTIVE) sigue dando lo que el plan incluye.
 *
 * Es la misma regla para entrar al sistema (hasValidAccess), para las features
 * (hasPlanFeature / isPremium) y para el barrido diario. Antes las features
 * miraban solo la fecha: durante la gracia del debito automatico el taller
 * entraba al panel pero sin WhatsApp, reportes ni nada del plan que esta
 * pagando.
 *
 *  - Sin fecha de fin: vigente (la adhesion sin primer cobro la corta el cron).
 *  - Fecha futura: vigente.
 *  - Fecha vencida: solo vale la gracia, y no para quien cancelo ni para el
 *    pago manual, donde no hay ningun cobro en camino.
 */
export function periodoPagoVigente(input: {
  currentPeriodEnd: string | null
  cancelAtPeriodEnd: boolean
  paymentProvider: string | null
  tienePreapproval: boolean
  ahora: Date
}): boolean {
  if (!input.currentPeriodEnd) return true
  if (new Date(input.currentPeriodEnd) > input.ahora) return true
  if (input.cancelAtPeriodEnd) return false
  if (input.paymentProvider === "MANUAL") return false
  return !venceLaGracia({
    tienePreapproval: input.tienePreapproval,
    currentPeriodEnd: input.currentPeriodEnd,
    ahora: input.ahora,
    proveedor: input.paymentProvider,
  })
}
