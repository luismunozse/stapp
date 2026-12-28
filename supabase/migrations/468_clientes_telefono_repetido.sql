-- 468: dos clientes del mismo taller pueden tener el mismo teléfono.
--
-- UNIQUE(organization_id, telefono) (001) frenaba el alta de quien comparte número con
-- otro cliente: una familia, una empresa con varios contactos. Ahora la app avisa de quién
-- es el teléfono y la persona decide si lo agrega igual (POST y PUT de /api/clientes).
--
-- La unicidad se conserva solo para el teléfono vacío: es lo que impide que un doble envío
-- cree dos clientes de práctica (348, app/api/onboarding/practica).
--
-- APLICAR DESPUÉS DE PUBLICAR EL CÓDIGO. Con el código anterior y sin esta restricción, el
-- alta repetida entra sin aviso y el catálogo carga un cliente nuevo en cada pedido de un
-- teléfono compartido. Al revés no hay riesgo: hasta aplicarla, "Agregar igual" responde
-- "Ya existe un cliente con ese teléfono", como hoy.
--
-- Sin CONCURRENTLY para que corra en la transacción de db-run. Si no consigue el bloqueo en
-- 3 s, corta sin cambiar nada y se reintenta. No cambia datos. Idempotente.
-- Rollback: rollback/468_rollback.sql.

SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

CREATE UNIQUE INDEX IF NOT EXISTS clientes_sin_telefono_unico_idx
  ON public.clientes (organization_id) WHERE telefono = '';

-- Reemplaza al índice que se va con la restricción: importar clientes y los pedidos del
-- catálogo buscan por teléfono exacto.
CREATE INDEX IF NOT EXISTS clientes_organization_telefono_idx
  ON public.clientes (organization_id, telefono);

ALTER TABLE public.clientes DROP CONSTRAINT IF EXISTS clientes_organization_id_telefono_key;
