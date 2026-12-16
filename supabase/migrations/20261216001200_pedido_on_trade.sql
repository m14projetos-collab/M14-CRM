-- Dados do pedido Bamba On Trade, sob as políticas existentes de m14_orders.
alter table public.m14_orders add column if not exists on_trade jsonb;
notify pgrst, 'reload schema';
