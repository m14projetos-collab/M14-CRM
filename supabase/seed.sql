-- =============================================================================
-- M14 Plataforma — SEED: modelos por nicho (serviços, produtos e categorias financeiras).
-- Rode depois das migrações. Idempotente. NÃO cria empresas nem dados de clientes.
-- Preços ficam em branco de propósito: cada empresa define os seus.
-- Para aplicar numa empresa: select m14_admin_seed_org('<slug-da-empresa>', '<nicho>');
-- =============================================================================
insert into public.m14_niche_templates (niche, kind, name, data) values
  -- Reparos e manutenção residencial
  ('reparos','servico','Visita técnica e orçamento','{"duration_min":60,"bookable":true}'),
  ('reparos','servico','Reparo hidráulico','{"duration_min":120,"bookable":true}'),
  ('reparos','servico','Reparo elétrico','{"duration_min":120,"bookable":true}'),
  ('reparos','servico','Instalação (chuveiro, torneira, luminária)','{"duration_min":60,"bookable":true}'),
  ('reparos','servico','Montagem de móveis','{"duration_min":120,"bookable":true}'),
  ('reparos','servico','Pintura','{"duration_min":480,"bookable":false}'),
  ('reparos','servico','Manutenção preventiva','{"duration_min":180,"bookable":true}'),
  ('reparos','produto','Plano de manutenção preventiva','{"product_kind":"assinatura"}'),
  ('reparos','produto','Guia digital de cuidados com a casa','{"product_kind":"infoproduto"}'),
  ('reparos','categoria_despesa','Peças e materiais','{}'),
  ('reparos','categoria_despesa','Ferramentas e equipamentos','{}'),
  -- Bamba · Rota Zona Sul (refri de fibra, lata 269 ml; preço ao ponto vem da Bamba)
  ('bamba','produto','Bamba Guaraná lata 269 ml','{"product_kind":"produto"}'),
  ('bamba','produto','Bamba Cola lata 269 ml','{"product_kind":"produto"}'),
  ('bamba','produto','Bamba Açaí lata 269 ml','{"product_kind":"produto"}'),
  ('bamba','servico','Degustação no ponto de venda','{"duration_min":30,"bookable":false}'),
  ('bamba','categoria_receita','Comissão de vendas Bamba','{}'),
  ('bamba','categoria_despesa','Deslocamento da rota','{}'),
  -- Escola
  ('escola','servico','Visita à escola','{"duration_min":60,"bookable":true}'),
  ('escola','servico','Entrevista de matrícula','{"duration_min":45,"bookable":true}'),
  ('escola','servico','Aula experimental','{"duration_min":60,"bookable":true}'),
  ('escola','produto','Mensalidade','{"product_kind":"mensalidade"}'),
  ('escola','produto','Taxa de matrícula','{"product_kind":"servico"}'),
  ('escola','produto','Material didático','{"product_kind":"produto"}'),
  ('escola','produto','Uniforme','{"product_kind":"produto"}'),
  ('escola','produto','Atividade extracurricular','{"product_kind":"assinatura"}'),
  ('escola','categoria_receita','Mensalidades','{}'),
  ('escola','categoria_receita','Matrículas','{}'),
  ('escola','categoria_despesa','Material pedagógico','{}'),
  -- Restaurantes
  ('restaurantes','servico','Reunião de apresentação','{"duration_min":30,"bookable":true}'),
  ('restaurantes','servico','Degustação','{"duration_min":60,"bookable":true}'),
  -- Advocacia
  ('advocacia','servico','Consulta inicial','{"duration_min":60,"bookable":true}'),
  ('advocacia','servico','Análise de contrato','{"duration_min":120,"bookable":false}'),
  ('advocacia','categoria_receita','Honorários','{}'),
  -- Clínicas
  ('clinicas','servico','Consulta','{"duration_min":50,"bookable":true}'),
  ('clinicas','servico','Retorno','{"duration_min":30,"bookable":true}'),
  -- Contabilidade
  ('contabilidade','servico','Reunião de diagnóstico','{"duration_min":60,"bookable":true}'),
  ('contabilidade','produto','Honorário mensal','{"product_kind":"mensalidade"}'),
  -- Categorias comuns a todos os nichos
  ('_todos','categoria_receita','Venda de serviços','{}'),
  ('_todos','categoria_receita','Venda de produtos','{}'),
  ('_todos','categoria_receita','Infoprodutos','{}'),
  ('_todos','categoria_receita','Mensalidades e assinaturas','{}'),
  ('_todos','categoria_despesa','Aluguel','{}'),
  ('_todos','categoria_despesa','Folha de pagamento','{}'),
  ('_todos','categoria_despesa','Impostos','{}'),
  ('_todos','categoria_despesa','Marketing e anúncios','{}'),
  ('_todos','categoria_despesa','Tarifas bancárias e de cobrança','{}'),
  ('_todos','categoria_despesa','Software e sistemas','{}'),
  ('_todos','categoria_despesa','Transporte e combustível','{}')
on conflict (niche, kind, name) do update set data = excluded.data;
