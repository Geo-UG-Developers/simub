-- Las huellas que quedaron «pendientes» con el flujo anterior (aprobación en persona) se activan:
-- ahora la cuenta la crea el Admin. con un código entregado en persona y la huella queda activa al registrarse.
update passkeys set aprobada = true, aprobada_por = coalesce(aprobada_por, 'automática (cambio de flujo)'), aprobada_en = coalesce(aprobada_en, now())
where not aprobada;
