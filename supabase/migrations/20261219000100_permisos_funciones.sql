-- SIMUB · Defensa en profundidad: las funciones del panel y las auxiliares internas ya revisan quién llama,
-- pero además ya no se pueden invocar sin sesión (rol anon). El panel siempre entra con sesión (authenticated)
-- y las funciones del servidor usan service_role, así que nada que funcione hoy deja de funcionar.
do $$ declare f record; begin
  for f in select p.oid::regprocedure as firma from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prokind = 'f'
             and (p.proname like 'panel\_%' or p.proname in ('_ts', 'turno_de', '_minutos_en', '_minutos_guardia', '_mes_de', '_mes_cerrado', '_asistencias_candado')
                  or p.prorettype = 'trigger'::regtype)
  loop
    execute format('revoke execute on function %s from public, anon', f.firma);
    execute format('grant execute on function %s to authenticated, service_role', f.firma);
  end loop;
end $$;
