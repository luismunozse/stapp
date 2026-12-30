-- Rollback de 471: sin estas filas los dos correos dejan de salir (el cron no falla).
-- Si se editaron desde el superadmin, se pierde la edición y su historial.
DELETE FROM email_templates WHERE type IN ('PAGO_UNICO_VENCE_5', 'PAGO_UNICO_VENCE_1');
