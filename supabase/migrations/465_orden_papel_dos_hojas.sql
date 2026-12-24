-- ============================================================================
-- Two-sheet A4 for the printed service order
-- ============================================================================
-- organizations.orden_formato_papel (migration 364) takes one more value: 'A4X2', the
-- reception order on two A4 sheets, one for the customer (terms in large print) and one for
-- the workshop. No organization changes: 'A4' stays the default and nobody is moved.
--
-- Apply it BEFORE the deploy that offers the option. With the old CHECK, saving 'A4X2' in
-- Configuracion fails the whole form with 23514. The old code never writes the new value, and
-- if it reads it, normalizeOrdenPapel() (lib/orden-papel.ts) turns it into A4.
--
-- LOCKS: ACCESS EXCLUSIVE on `organizations` until the transaction ends, with a validation scan
-- of the table (about 400 rows). lock_timeout bounds the wait, not the hold: if it aborts,
-- nothing was applied, run the file again.
--
-- Re-runnable: the constraint is dropped if it exists and added again.
-- Rollback: rollback/465_rollback.sql.
-- ============================================================================

SET LOCAL lock_timeout = '3s';

ALTER TABLE organizations
  DROP CONSTRAINT IF EXISTS organizations_orden_formato_papel_check;

ALTER TABLE organizations
  ADD CONSTRAINT organizations_orden_formato_papel_check
    CHECK (orden_formato_papel IN ('A4', 'A4X2', 'A5', 'A6'));

COMMENT ON COLUMN organizations.orden_formato_papel IS
  'Paper size of the printed service order PDF: A4 (default, one page with customer part and workshop stub), A4X2 (reception order on two A4 sheets, customer and workshop), A5 or A6 (single-column layouts for small sheets). Always read through normalizeOrdenPapel: a NULL, an unknown value or a missing column all mean A4.';
