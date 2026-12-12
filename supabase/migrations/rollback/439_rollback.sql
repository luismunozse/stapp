-- Rollback de la 439: quita la función de uso por servicio (no toca datos).
DROP FUNCTION IF EXISTS servicios_uso(TEXT);
