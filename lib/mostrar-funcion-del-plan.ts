import { hasPlanFeature } from "@/lib/subscriptions"

/**
 * `hasPlanFeature` para decidir si una pantalla muestra una función. Si no se puede leer la
 * suscripción, la muestra: esconderla o pedir que mejore el plan sería falso para quien lo
 * paga, y si no le corresponde la frena la API al usarla. Para autorizar, `hasPlanFeature`.
 */
export async function mostrarFuncionDelPlan(organizationId: string, featureKey: string): Promise<boolean> {
  try {
    return await hasPlanFeature(organizationId, featureKey)
  } catch (err) {
    console.error(`No se pudo leer si el plan incluye ${featureKey}:`, err)
    return true
  }
}
