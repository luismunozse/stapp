// @vitest-environment jsdom
import { render, screen } from "@testing-library/react"
import { expect, it } from "vitest"
import { OrgUsageTab } from "@/app/superadmin/organizaciones/[id]/_components/org-usage-tab"
import type { OrganizationUsage } from "@/types/superadmin"

it("el período arranca el día 1, no el último del mes anterior", () => {
  // La base guarda el comienzo del mes en UTC: en Argentina todavía es el 30/11 a las 21.
  const usage = { ordenes_count: 2, ordenes_mes_actual: 2, storage_used_mb: 0, periodo_inicio: "2026-12-01T00:00:00+00:00" } as OrganizationUsage
  render(<OrgUsageTab usage={usage} />)
  expect(screen.getByText(/Período inicio/)).toHaveTextContent("01/12/2026")
})
