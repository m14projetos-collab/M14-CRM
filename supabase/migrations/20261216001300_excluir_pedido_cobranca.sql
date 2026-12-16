-- Cobrança excluída remove seu pedido. Pedido sem cobrança pode ser apagado direto.
alter table public.m14_orders drop constraint if exists m14_orders_charge_id_fkey;
alter table public.m14_orders add constraint m14_orders_charge_id_fkey
  foreign key (charge_id) references public.m14_charges(id) on delete cascade;
create index if not exists m14_orders_charge_idx on public.m14_orders(charge_id) where charge_id is not null;

drop policy if exists "m14 order delete without charge" on public.m14_orders;
create policy "m14 order delete without charge" on public.m14_orders
  as restrictive for delete to authenticated using (charge_id is null);

create or replace function public.m14_guard_linked_charge_delete()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if pg_trigger_depth() = 1 and exists (select 1 from public.m14_orders where charge_id = old.id)
    and (old.status = 'paga' or old.paid_at is not null or coalesce(old.paid_amount, 0) > 0
      or nullif(old.nfse_number, '') is not null or nullif(old.provider_id, '') is not null
      or exists (select 1 from public.m14_fin_entries where charge_id = old.id)
      or exists (select 1 from public.m14_fiscal_docs where charge_id = old.id)) then
    raise exception 'Esta cobrança tem registro de pagamento, financeiro, fiscal ou do provedor.' using errcode = '23514';
  end if;
  return old;
end;
$$;
revoke all on function public.m14_guard_linked_charge_delete() from public, anon, authenticated;
drop trigger if exists m14_guard_linked_charge_delete on public.m14_charges;
create trigger m14_guard_linked_charge_delete before delete on public.m14_charges
  for each row execute function public.m14_guard_linked_charge_delete();

create or replace function public.m14_keep_order_charge()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.charge_id is not null and new.charge_id is distinct from old.charge_id then
    raise exception 'O vínculo do pedido só é removido pela exclusão da cobrança.' using errcode = '23514';
  end if;
  return new;
end;
$$;
drop trigger if exists m14_keep_order_charge on public.m14_orders;
create trigger m14_keep_order_charge before update of charge_id on public.m14_orders
  for each row execute function public.m14_keep_order_charge();

create or replace function public.m14_cleanup_deleted_order()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.status = 'entregue' then
    update public.m14_products p set stock = p.stock + returned.qty
    from (select product_id, sum(qty) as qty from public.m14_order_items
          where order_id = old.id and product_id is not null group by product_id) returned
    where p.id = returned.product_id and p.org_id = old.org_id and p.stock is not null;
  end if;

  -- As notas antigas do On Trade não tinham referência. Só remove uma correspondência inequívoca.
  delete from public.m14_activities a
  where a.org_id = old.org_id and a.account_id = old.account_id and a.kind = 'note' and (
    a.id = old.id
    or (a.title = 'Pedido #' || upper(left(replace(old.id::text, '-', ''), 6)) || ' criado'
        and not exists (select 1 from public.m14_orders o where o.id <> old.id and o.account_id = old.account_id
          and left(replace(o.id::text, '-', ''), 6) = left(replace(old.id::text, '-', ''), 6)))
    or (old.on_trade is not null and old.on_trade <> '{}'::jsonb and a.title = 'Pedido On Trade criado'
        and a.created_at between old.created_at and old.created_at + interval '5 seconds'
        and 1 = (select count(*) from public.m14_activities b where b.account_id = a.account_id
          and b.kind = 'note' and b.title = a.title
          and b.created_at between old.created_at and old.created_at + interval '5 seconds')
        and not exists (select 1 from public.m14_orders o where o.id <> old.id and o.account_id = old.account_id
          and o.on_trade is not null and o.on_trade <> '{}'::jsonb
          and a.created_at between o.created_at and o.created_at + interval '5 seconds')));
  return old;
end;
$$;
revoke all on function public.m14_cleanup_deleted_order() from public, anon, authenticated;
drop trigger if exists m14_cleanup_deleted_order on public.m14_orders;
create trigger m14_cleanup_deleted_order before delete on public.m14_orders
  for each row execute function public.m14_cleanup_deleted_order();

-- Só notas novas com o identificador do pedido usam este canal.
create or replace function public.m14_guard_order_note()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.channel = 'Pedido do CRM' then
    perform 1 from public.m14_orders o where o.id = new.id and o.account_id = new.account_id
      and o.org_id = new.org_id for key share;
    if not found then raise exception 'O pedido desta nota não existe.' using errcode = '23503'; end if;
  end if;
  return new;
end;
$$;
revoke all on function public.m14_guard_order_note() from public, anon, authenticated;
drop trigger if exists m14_z_guard_order_note on public.m14_activities;
-- O preenchimento de org_id ocorre antes deste gatilho, por ordem alfabética.
create trigger m14_z_guard_order_note before insert or update on public.m14_activities
  for each row execute function public.m14_guard_order_note();

create or replace function public.m14_delete_order(p_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  delete from public.m14_orders where id = p_id and charge_id is null;
  if not found then
    raise exception 'Pedido indisponível para excluir. Se tiver cobrança, exclua em Cobranças.' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.m14_delete_charge(p_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  delete from public.m14_charges where id = p_id;
  if not found then raise exception 'Cobrança indisponível para excluir.' using errcode = '42501'; end if;
end;
$$;
revoke all on function public.m14_delete_order(uuid), public.m14_delete_charge(uuid) from public, anon;
grant execute on function public.m14_delete_order(uuid), public.m14_delete_charge(uuid) to authenticated;

-- Trava o pedido durante a emissão para uma exclusão concorrente não deixar cobrança órfã.
create or replace function public.m14_charge_order(p_id uuid, p_due date, p_method text)
returns public.m14_charges language plpgsql security invoker set search_path = '' as $$
declare
  pedido public.m14_orders;
  cobranca public.m14_charges;
begin
  select * into pedido from public.m14_orders where id = p_id for update;
  if not found or pedido.status <> 'aberto' or pedido.total <= 0 then
    raise exception 'Pedido indisponível para gerar cobrança.' using errcode = '42501';
  end if;
  if pedido.charge_id is not null then
    select * into cobranca from public.m14_charges where id = pedido.charge_id;
    if found then return cobranca; end if;
    raise exception 'O pedido já tem cobrança.' using errcode = '42501';
  end if;
  insert into public.m14_charges(org_id, niche, account_id, description, amount, due_date, method)
    select pedido.org_id, a.niche, a.id, 'Pedido #' || upper(left(replace(pedido.id::text, '-', ''), 6)),
      pedido.total, p_due, p_method
    from public.m14_accounts a where a.id = pedido.account_id
    returning * into cobranca;
  if not found then raise exception 'Cliente indisponível.' using errcode = '42501'; end if;
  update public.m14_orders set charge_id = cobranca.id where id = pedido.id;
  if not found then raise exception 'Sem permissão para atualizar o pedido.' using errcode = '42501'; end if;
  return cobranca;
end;
$$;
revoke all on function public.m14_charge_order(uuid, date, text) from public, anon;
grant execute on function public.m14_charge_order(uuid, date, text) to authenticated;

notify pgrst, 'reload schema';
