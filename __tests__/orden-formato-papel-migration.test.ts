// @vitest-environment node
import { describe, it, expect } from "vitest"
import { collapse, readByMarker, readBySuffix, stripComments } from "./helpers/sql-text"
import { ORDEN_PAPEL_OPCIONES, ORDEN_PAPEL_DEFAULT } from "@/lib/orden-papel"

// organizations.orden_formato_papel is applied by hand and there is no Postgres in CI: this pins by
// text what vitest cannot execute (the verify probes cover the runtime). Files resolve by suffix or
// marker, never by number, so the renumber at merge time breaks nothing.

const migRaw = () => readBySuffix("_orden_formato_papel.sql")
const rollbackRaw = () => readByMarker("rollback", "Rollback of orden_formato_papel")
const probesRaw = () => readByMarker("verify", "Verification of orden_formato_papel")

/** Header prose with the wrapped comment lines joined. */
const header = (raw: string, firstStatement: string) =>
  raw.slice(0, raw.indexOf(firstStatement)).replace(/\n--\s?/g, " ").replace(/\s+/g, " ")

/** Splits comment-free SQL on `;` outside single-quoted literals and `$$` bodies. */
function statements(raw: string): string[] {
  const text = collapse(raw)
  const out: string[] = []
  let cur = ""
  let quoted = false
  let dollar = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (!dollar && ch === "'") quoted = !quoted
    if (!quoted && text.startsWith("$$", i)) {
      dollar = !dollar
      cur += "$$"
      i++
      continue
    }
    if (ch === ";" && !quoted && !dollar) {
      out.push(cur.trim())
      cur = ""
    } else cur += ch
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}

const ADD_COLUMN =
  "ALTER TABLE organizations ADD COLUMN IF NOT EXISTS orden_formato_papel TEXT NOT NULL DEFAULT 'A4' CHECK (orden_formato_papel IN ('A4', 'A5', 'A6'))"
const DROP_COLUMN = "ALTER TABLE organizations DROP COLUMN IF EXISTS orden_formato_papel"

describe("orden_formato_papel migration: the column", () => {
  it("starts with SET LOCAL lock_timeout and opens no transaction of its own", () => {
    expect(statements(migRaw())[0]).toBe("SET LOCAL lock_timeout = '3s'")
    expect(stripComments(migRaw())).not.toMatch(/^\s*BEGIN\s*;/im)
    expect(collapse(migRaw())).not.toMatch(/\bCOMMIT\b/i)
  })

  it("adds exactly one column, idempotently: TEXT NOT NULL DEFAULT 'A4' with a CHECK on the three original sizes", () => {
    const alters = statements(migRaw()).filter((s) => /^ALTER TABLE/i.test(s))
    expect(alters).toEqual([ADD_COLUMN])
  })

  it("touches only organizations: the lock_timeout, the ALTER and the column COMMENT, nothing else", () => {
    const rest = statements(migRaw()).slice(1)
    expect(rest).toHaveLength(2)
    for (const s of rest) {
      expect(s).toMatch(/^(ALTER TABLE organizations |COMMENT ON COLUMN organizations\.orden_formato_papel IS )/)
    }
    expect(collapse(migRaw())).not.toMatch(/\b(INSERT|UPDATE|DELETE|CREATE|DROP|TRUNCATE|GRANT|REVOKE)\b/i)
  })

  it("the default is the app's default", () => {
    expect(/DEFAULT '([^']+)'/.exec(collapse(migRaw()))?.[1]).toBe(ORDEN_PAPEL_DEFAULT)
  })

  it("documents the column with a COMMENT that is more than a placeholder", () => {
    const comment = statements(migRaw()).find((s) => s.startsWith("COMMENT ON COLUMN"))
    expect(comment).toBeDefined()
    const text = /IS '(.*)'$/.exec(comment!)?.[1] ?? ""
    expect(text.length).toBeGreaterThan(60)
    expect(text).toMatch(/A4/)
  })

  it("says why A4 is the default, that a missing column reads as A4, and what it locks", () => {
    const h = header(migRaw(), "SET LOCAL lock_timeout")
    expect(h).toMatch(/DEFAULT 'A4'/)
    expect(h).toMatch(/missing column/i)
    expect(h).toMatch(/ACCESS EXCLUSIVE/)
  })
})

describe("orden_formato_papel rollback file", () => {
  it("sets its own lock_timeout first and does nothing but drop the column", () => {
    const s = statements(rollbackRaw())
    expect(s[0]).toBe("SET LOCAL lock_timeout = '3s'")
    expect(s.slice(1)).toEqual([DROP_COLUMN])
  })

  it("warns that the organizations' choices are lost, offers an export SELECT, deletes no rows", () => {
    const raw = rollbackRaw()
    expect(header(raw, "SET LOCAL lock_timeout")).toMatch(/choices are lost/i)
    expect(raw).toMatch(/--\s+SELECT\b[^\n]*orden_formato_papel/)
    expect(collapse(raw)).not.toMatch(/\b(DELETE|TRUNCATE|UPDATE|INSERT)\b/i)
  })

  it("says the code degrades by itself: without the column every order prints on A4", () => {
    const h = header(rollbackRaw(), "SET LOCAL lock_timeout")
    expect(h).toMatch(/with the column missing/)
    expect(h).toMatch(/A4/)
  })
})

describe("orden_formato_papel probes file", () => {
  const BEGIN_MARK = "-- ROLLBACK:BEGIN"
  const END_MARK = "-- ROLLBACK:END"

  it("opens a transaction, ends in ROLLBACK, never commits", () => {
    const s = statements(probesRaw())
    expect(s[0]).toBe("BEGIN")
    expect(s.at(-1)).toBe("ROLLBACK")
    expect(s).not.toContain("COMMIT")
  })

  it("accumulates in _r and returns ONE result: a single top-level SELECT, right before the ROLLBACK", () => {
    const s = statements(probesRaw())
    const selects = s.filter((x) => /^SELECT\b/i.test(x))
    expect(selects).toEqual(["SELECT orden, probe, esperado, obtenido FROM _r ORDER BY orden, probe"])
    expect(s.at(-2)).toBe(selects[0])
  })

  it("gives every probe row its own unique orden", () => {
    const text = collapse(probesRaw())
    const ordenes = [...text.matchAll(/INSERT INTO _r (?:VALUES \(|SELECT )(\d+),/g)].map((m) => m[1])
    const viaHelper = [...text.matchAll(/pg_temp\.probe\((\d+),/g)].map((m) => m[1])
    const all = [...ordenes, ...viaHelper]
    expect(all.length).toBeGreaterThanOrEqual(8)
    expect(new Set(all).size).toBe(all.length)
  })

  it("creates the scratch org WITHOUT naming the column, so the DEFAULT is what gets tested", () => {
    const insert = /INSERT INTO organizations \(([^)]*)\)/.exec(collapse(probesRaw()))
    expect(insert).not.toBeNull()
    expect(insert![1]).not.toMatch(/orden_formato_papel/)
  })

  it("expects NOT NULL (23502) and CHECK (23514) violations, through the SQLSTATE helper", () => {
    const text = collapse(probesRaw())
    expect(text).toMatch(/pg_temp\.probe\(\d+, '[^']+', '23502', 'UPDATE organizations SET orden_formato_papel = NULL/)
    expect(text).toMatch(/pg_temp\.probe\(\d+, '[^']+', '23514', 'UPDATE organizations SET orden_formato_papel = ''A3''/)
  })

  it("guards the count probes against a vacuous pass: it also records that organizations exist", () => {
    const text = collapse(probesRaw())
    expect(text).toMatch(/orden_formato_papel IS DISTINCT FROM 'A4'/)
    expect(text).toMatch(/count\(\*\) > 0/)
  })

  it("runs the rollback rehearsal inline, verbatim: the marked block equals the rollback file", () => {
    const raw = probesRaw()
    const from = raw.indexOf(BEGIN_MARK)
    const to = raw.indexOf(END_MARK)
    expect(from).toBeGreaterThan(-1)
    expect(to).toBeGreaterThan(from)
    const inline = raw.slice(from + BEGIN_MARK.length, to)
    expect(statements(inline)).toEqual(statements(rollbackRaw()))
  })

  it("checks after the rehearsal that the column is gone and the organizations survive", () => {
    const raw = probesRaw()
    const after = collapse(raw.slice(raw.indexOf(END_MARK)))
    expect(after).toMatch(/column_name = 'orden_formato_papel'/)
    expect(after).toMatch(/count\(\*\) FROM organizations/)
  })
})

describe("orden_papel_dos_hojas migration: the CHECK takes the two-sheet A4", () => {
  const raw = () => readBySuffix("_orden_papel_dos_hojas.sql")
  const back = () => readByMarker("rollback", "Rollback of orden_papel_dos_hojas")
  const sizes = (sql: string) =>
    [...(/orden_formato_papel IN \(([^)]*)\)/.exec(collapse(sql))?.[1] ?? "").matchAll(/'([^']+)'/g)].map((m) => m[1])

  it("the sizes the database accepts are exactly the ones the app offers", () => {
    expect(sizes(raw())).toEqual(ORDEN_PAPEL_OPCIONES.map((o) => o.value))
  })

  it("only swaps the CHECK and the COMMENT: it touches no row and opens no transaction", () => {
    const s = statements(raw())
    expect(s[0]).toBe("SET LOCAL lock_timeout = '3s'")
    expect(s[1]).toBe("ALTER TABLE organizations DROP CONSTRAINT IF EXISTS organizations_orden_formato_papel_check")
    expect(s[2]).toMatch(/^ALTER TABLE organizations ADD CONSTRAINT organizations_orden_formato_papel_check CHECK /)
    expect(s[3]).toMatch(/^COMMENT ON COLUMN organizations\.orden_formato_papel IS /)
    expect(s).toHaveLength(4)
  })

  it("the rollback moves the two-sheet organizations to A4 before narrowing the CHECK", () => {
    const s = statements(back())
    expect(s[0]).toBe("SET LOCAL lock_timeout = '3s'")
    expect(s[1]).toBe("UPDATE organizations SET orden_formato_papel = 'A4' WHERE orden_formato_papel = 'A4X2'")
    expect(sizes(back())).toEqual(["A4", "A5", "A6"])
  })
})
