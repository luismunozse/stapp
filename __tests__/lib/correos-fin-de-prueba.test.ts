// @vitest-environment node
/**
 * Los correos de fin de prueba amenazaban con perder el acceso, el POS, la caja y los usuarios. Al
 * terminar la prueba la cuenta pasa al plan Free, que incluye todo eso con límites.
 */
import { describe, it, expect } from "vitest"
import { getLifecycleEmail } from "@/lib/emails/lifecycle-templates"
import { buildTrialDay25Email, buildTrialDay28Email, getReactivationEmailHtml } from "@/lib/emails/fin-de-prueba"
import { FREE_PLAN_LIMITS_FALLBACK } from "@/lib/plan-copy"
import { CONTACT_EMAIL } from "@/lib/contact"

const data = { nombre: "Ana", organizacion: "Taller Norte", slug: "taller-norte" }
const enlace = "https://taller-norte.stapp.com.ar/configuracion/billing"
const texto = ({ subject, html }: { subject: string; html: string }) =>
  `${subject}\n${html.replace(/<style>[\s\S]*?<\/style>/g, "")}`.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")

const CORREOS: [string, string][] = [
  ["faltan 5 días", texto(getLifecycleEmail("TRIAL_EXPIRING_5", data))],
  ["falta 1 día", texto(getLifecycleEmail("TRIAL_EXPIRING_1", data))],
  ["terminó", texto(getLifecycleEmail("TRIAL_EXPIRED", data))],
  ["refuerzo del día 25", texto(buildTrialDay25Email("Ana", "Taller Norte", enlace))],
  ["refuerzo del día 28", texto(buildTrialDay28Email("Ana", "Taller Norte", enlace))],
  ["7 días más", texto({ subject: "", html: getReactivationEmailHtml("Ana", "Taller Norte", enlace) })],
]

describe.each(CORREOS)("Correo de fin de prueba: %s", (_caso, t) => {
  it("dice que la cuenta sigue en el plan Free, con los datos", () => {
    expect(t).toMatch(/plan Free/)
    expect(t).toMatch(/tus datos/i)
  })

  it("no amenaza con perder algo que el plan Free incluye", () => {
    expect(t).not.toMatch(/perder[áé]s acceso|perdés acceso|no perdés|no pierdas|para volver|retomar|reactivar mi cuenta|activar mi cuenta/i)
    expect(t).not.toMatch(/no podrás cobrar|solo el admin|múltiples usuarios/i)
  })

  it("no pide responder a una casilla que nadie lee", () => {
    expect(t).not.toMatch(/respondé a este correo/i)
  })
})

describe("Lo que cambia al pasar a Free", () => {
  it.each([CORREOS[3], CORREOS[4]])("%s: nombra lo que se deja de tener y los límites reales", (_caso, t) => {
    expect(t).toMatch(/Avisos automáticos por WhatsApp/)
    expect(t).toMatch(/Reportes avanzados/)
    expect(t).toContain(`hasta ${FREE_PLAN_LIMITS_FALLBACK.ordenes} órdenes por mes`)
    expect(t).toMatch(/POS/)
  })

  it("el último aviso da la casilla de soporte", () => {
    expect(CORREOS[1][1]).toContain(CONTACT_EMAIL)
  })
})
