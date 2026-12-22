-- Verificacion de 452 (tasas de IVA del negocio). Debe devolver 1 fila:
-- organizations.iva_tasas | ARRAY | YES
SELECT table_name || '.' || column_name AS columna, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'organizations' AND column_name = 'iva_tasas';

-- Debe devolver 1 fila con el CHECK organizations_iva_tasas_check.
SELECT conname FROM pg_constraint
WHERE conrelid = 'public.organizations'::regclass AND conname = 'organizations_iva_tasas_check';
