-- Verificacion de 453. Debe devolver 1 fila cuya definicion incluye izquierdo y derecho.
SELECT conname, pg_get_constraintdef(oid) AS definicion
FROM pg_constraint
WHERE conrelid = 'public.orden_danos'::regclass AND contype = 'c'
  AND pg_get_constraintdef(oid) LIKE '%vista%';
