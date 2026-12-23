import { describe, it, expect } from "vitest"
import { render, screen } from "@testing-library/react"
import { BlogCta } from "@/components/blog/blog-cta"

describe("BlogCta", () => {
  it.each(["inline", "block"] as const)("%s: los CTA son enlaces, sin un botón anidado adentro", (variant) => {
    render(<BlogCta variant={variant} />)
    expect(screen.getByRole("link", { name: "Probar gratis" })).toHaveAttribute("href", "/registro?plan=profesional")
    expect(screen.queryByRole("button")).toBeNull()
  })

  it("block: también enlaza a los planes", () => {
    render(<BlogCta />)
    expect(screen.getByRole("link", { name: "Ver planes" })).toHaveAttribute("href", "/precios")
  })
})
