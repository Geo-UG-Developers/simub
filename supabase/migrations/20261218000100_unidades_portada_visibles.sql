-- SIMUB · Portada: se publican también el camión escalera, la Máquina 16, el Rescate 13 y el Utilitario 09
-- (pedido por el administrador). Lo que falta (año o cómo llegó) simplemente no se muestra en la tarjeta.
update unidades set visible_sitio = true where nombre in ('E-15', 'M-16', 'R-13', 'U-09');
