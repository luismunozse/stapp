-- 447: elegir en qué estados se avisa al cliente.
--
-- Hoy cada cambio de estado de una orden le manda un WhatsApp (y un email) al
-- cliente. Si el equipo entra, se diagnostica, se presupuesta y se repara en el
-- mismo día, le llegan cinco o seis mensajes. Los talleres piden avisar solo en
-- algunos estados (por ejemplo Recibido, Presupuestado y Reparado).
--
-- Se guarda la lista de estados que NO se avisan: vacía = se avisan todos, que
-- es el comportamiento actual, así ninguna org nota el cambio hasta que toque
-- la configuración. Solo afecta el aviso automático de cambio de estado; el
-- presupuesto con monto, la garantía y los mensajes manuales siguen igual.

ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS avisos_estado_omitidos TEXT[] NOT NULL DEFAULT '{}';

NOTIFY pgrst, 'reload schema';
