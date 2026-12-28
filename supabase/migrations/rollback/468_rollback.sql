-- Rollback de 468. Falla, sin cambiar nada, si ya hay clientes que comparten teléfono:
-- primero hay que decidir qué hacer con ellos. Para verlos:
--   SELECT organization_id, telefono, count(*) FROM clientes GROUP BY 1, 2 HAVING count(*) > 1;
SET LOCAL lock_timeout = '3s';
ALTER TABLE public.clientes
  ADD CONSTRAINT clientes_organization_id_telefono_key UNIQUE (organization_id, telefono);
DROP INDEX IF EXISTS public.clientes_organization_telefono_idx;
DROP INDEX IF EXISTS public.clientes_sin_telefono_unico_idx;
