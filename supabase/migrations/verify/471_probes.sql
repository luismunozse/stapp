-- Verificación de 471 (correos de pago único).
-- node scripts/db-run.mjs supabase/migrations/verify/471_probes.sql   (termina en ROLLBACK)
-- Resultado: dos filas, ok = true.
SELECT type, status, category, status = 'PUBLISHED' AND category = 'retention' AS ok
  FROM email_templates
 WHERE type IN ('PAGO_UNICO_VENCE_5', 'PAGO_UNICO_VENCE_1')
 ORDER BY type;
