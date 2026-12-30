-- 471: correos que avisan que vence un pago único (5 días y 1 día antes).
--
-- Quien paga por única vez renueva por su cuenta y hasta ahora nadie le avisaba.
-- El cron lifecycle-emails solo manda un tipo de correo si tiene su fila
-- publicada en email_templates (sin fila, resolveTemplate lo bloquea). Con el
-- cuerpo vacío usa el texto del código, como los demás; desde el superadmin se
-- pueden editar o apagar.

INSERT INTO email_templates (type, category, label, description, subject, html_body, variables, status, notes) VALUES
  ('PAGO_UNICO_VENCE_5', 'retention', 'Plan vence en 5 días', 'Pago único: 5 días antes de vencer', '', '', '["nombre","organizacion","slug","vence","margenHasta","billingUrl"]'::jsonb, 'PUBLISHED', 'Usa el texto del código hasta que se edite'),
  ('PAGO_UNICO_VENCE_1', 'retention', 'Plan vence en 1 día', 'Pago único: último día', '', '', '["nombre","organizacion","slug","vence","margenHasta","billingUrl"]'::jsonb, 'PUBLISHED', 'Usa el texto del código hasta que se edite')
ON CONFLICT (type) DO NOTHING;
