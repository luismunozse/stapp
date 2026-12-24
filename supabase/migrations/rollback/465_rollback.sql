-- Rollback of orden_papel_dos_hojas: orden_formato_papel goes back to A4, A5 and A6.
--
-- WHAT IS LOST: the choice of the organizations that picked the two-sheet A4. They print on the
-- one-sheet A4 again. To restore them after a later re-apply, export them first:
--
--   SELECT id, nombre, slug FROM organizations WHERE orden_formato_papel = 'A4X2';
--
-- Revert the PR that offers the option first: with it live, saving 'A4X2' would fail with 23514.
--
-- LOCKS: ACCESS EXCLUSIVE on `organizations` until the transaction ends. lock_timeout bounds the
-- wait: if it aborts, nothing was applied, run it again.

SET LOCAL lock_timeout = '3s';

UPDATE organizations SET orden_formato_papel = 'A4' WHERE orden_formato_papel = 'A4X2';

ALTER TABLE organizations
  DROP CONSTRAINT IF EXISTS organizations_orden_formato_papel_check;

ALTER TABLE organizations
  ADD CONSTRAINT organizations_orden_formato_papel_check
    CHECK (orden_formato_papel IN ('A4', 'A5', 'A6'));
