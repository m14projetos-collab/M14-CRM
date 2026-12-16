begin;
select public.m14_admin_create_org('Teste de exclusão', 'dono@redilar.com', 'teste-excluir');
set local role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);

do $$
declare
  org uuid := (select id from public.m14_orgs where slug = 'teste-excluir');
  cliente uuid := gen_random_uuid();
  produto uuid := gen_random_uuid();
  pedido uuid := gen_random_uuid();
  cobranca uuid;
  nota_legada uuid := gen_random_uuid();
begin
  insert into public.m14_accounts(id,org_id,niche,name) values (cliente,org,'bamba','Cliente fictício');
  insert into public.m14_products(id,org_id,niche,name,stock) values (produto,org,'bamba','Produto fictício',8);
  insert into public.m14_orders(id,org_id,account_id,on_trade) values (pedido,org,cliente,'{"tipo":"venda"}');
  insert into public.m14_order_items(org_id,order_id,product_id,description,qty,unit_price) values (org,pedido,produto,'Produto',2,10);
  insert into public.m14_activities(id,org_id,account_id,niche,kind,channel,title) values
    (pedido,org,cliente,'bamba','note','Pedido do CRM','Pedido criado');
  insert into public.m14_activities(id,org_id,account_id,niche,kind,title) values
    (nota_legada,org,cliente,'bamba','note','Pedido On Trade criado');

  cobranca := (public.m14_charge_order(pedido,current_date,'pix')).id;
  if (public.m14_charge_order(pedido,current_date,'pix')).id <> cobranca then raise exception 'Cobrança duplicada'; end if;
  begin
    perform public.m14_delete_order(pedido);
    raise exception 'Pedido com cobrança foi excluído diretamente';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.m14_orders set charge_id = null where id = pedido;
    raise exception 'Foi possível desligar a cobrança';
  exception when check_violation then null;
  end;

  update public.m14_orders set status = 'entregue' where id = pedido;
  perform public.m14_delete_charge(cobranca);
  if exists (select 1 from public.m14_orders where id = pedido)
    or exists (select 1 from public.m14_charges where id = cobranca)
    or exists (select 1 from public.m14_order_items where order_id = pedido)
    or exists (select 1 from public.m14_activities where id in (pedido, nota_legada))
    or (select stock from public.m14_products where id = produto) <> 10 then
    raise exception 'Falha na exclusão em conjunto ou na devolução do estoque';
  end if;

  pedido := gen_random_uuid();
  insert into public.m14_orders(id,org_id,account_id) values (pedido,org,cliente);
  perform public.m14_delete_order(pedido);
  if exists (select 1 from public.m14_orders where id = pedido) then raise exception 'Pedido sem cobrança permaneceu'; end if;
  begin
    insert into public.m14_activities(id,org_id,account_id,niche,kind,channel,title) values
      (pedido,org,cliente,'bamba','note','Pedido do CRM','Nota órfã');
    raise exception 'Nota órfã foi aceita';
  exception when foreign_key_violation then null;
  end;

  pedido := gen_random_uuid();
  insert into public.m14_orders(id,org_id,account_id) values (pedido,org,cliente);
  insert into public.m14_order_items(org_id,order_id,description,qty,unit_price) values (org,pedido,'Produto',1,10);
  cobranca := (public.m14_charge_order(pedido,current_date,'pix')).id;
  update public.m14_charges set status = 'paga', paid_amount = 10 where id = cobranca;
  begin
    perform public.m14_delete_charge(cobranca);
    raise exception 'Cobrança paga foi excluída';
  exception when check_violation then null;
  end;
end;
$$;
rollback;
