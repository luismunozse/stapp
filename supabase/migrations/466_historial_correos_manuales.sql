-- 466: historial de los correos que un taller escribe a mano (/emails).
--
-- La 070 creaba admin_emails pero nunca se aplicó en producción: el correo salía,
-- el registro fallaba en silencio y la pantalla mostraba "No hay emails enviados".
--
-- Diferencias con la 070:
--   * sent_by queda en NULL si se borra el usuario; antes impedía borrarlo.
--   * Solo entra service_role: guarda direcciones y textos de los clientes, y las
--     dos rutas que la usan ya exigen ADMIN.
--
-- Sirve igual si la 070 (y las políticas de la 201) ya estaban. Idempotente.
-- Rollback: rollback/466_rollback.sql. Verificación: verify/466_probes.sql.

SET LOCAL lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS public.admin_emails (
  id                  TEXT PRIMARY KEY DEFAULT generate_cuid(),
  organization_id     TEXT NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  sent_by             TEXT,
  destinatario_email  TEXT NOT NULL,
  destinatario_nombre TEXT,
  destinatario_tipo   TEXT,
  destinatario_id     TEXT,
  asunto              TEXT NOT NULL,
  contenido           TEXT NOT NULL,
  estado              TEXT NOT NULL DEFAULT 'ENVIADO',
  error_message       TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.admin_emails ALTER COLUMN sent_by DROP NOT NULL;
ALTER TABLE public.admin_emails DROP CONSTRAINT IF EXISTS admin_emails_sent_by_fkey;
ALTER TABLE public.admin_emails ADD CONSTRAINT admin_emails_sent_by_fkey
  FOREIGN KEY (sent_by) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE public.admin_emails DROP CONSTRAINT IF EXISTS admin_emails_estado_check;
ALTER TABLE public.admin_emails ADD CONSTRAINT admin_emails_estado_check
  CHECK (estado IN ('ENVIADO', 'ERROR'));

CREATE INDEX IF NOT EXISTS admin_emails_org_created_idx
  ON public.admin_emails (organization_id, created_at DESC);

ALTER TABLE public.admin_emails ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_emails FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.admin_emails TO service_role;

-- PostgREST tiene que enterarse de la tabla nueva sin reiniciar.
NOTIFY pgrst, 'reload schema';
