-- Tipo de cuenta «Elemento» (va en su propio archivo: un valor nuevo de un enum no se puede usar
-- en la misma transacción en que se agrega).
alter type rol_panel add value if not exists 'elemento';
