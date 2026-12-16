// M14 CRM — permissões por pessoa e cargos por nicho.
// O banco é quem manda (migração 11: m14_can + políticas restritivas por área). Esta tela só espelha: esconde o que a pessoa não pode abrir
// e avisa quando é somente leitura. Dono e administrador veem tudo; sem login (modo local) tudo fica liberado.
import { sync } from "./store.js";

export const LEVELS = { none: "Sem acesso", view: "Só ver", edit: "Ver e alterar" };

/** Áreas do sistema. views = telas que a área libera. O banco aplica por área; itens dentro da área seguem a mesma regra. */
export const AREAS = {
  comercial:  { label: "Comercial", desc: "Carteira, pipeline, agenda, ligações, agentes e metas", views: ["contas", "pipeline", "agenda", "ligacoes", "agentes", "playbook", "ambulante", "eventos", "vendas"] },
  captacao:   { label: "Captação e Receita", desc: "Captar leads, prospecção e busca de CNPJ na base da Receita", views: ["captar", "prospeccao"] },
  campo:      { label: "Campo", desc: "Rota de visitas e roteiro do dia", views: ["rota"] },
  campanhas:  { label: "Campanhas", desc: "Páginas de captura e mensagens em massa", views: ["campanhas"] },
  operacao:   { label: "Operação", desc: "Atendimentos, ordens de serviço, pedidos e ferramentas do segmento", views: ["atendimentos", "os", "ferramentas", "pedidos"] },
  estoque:    { label: "Estoque e produtos", desc: "Produtos, estoque e pedidos", views: ["produtos", "estoque"] },
  financeiro: { label: "Financeiro", desc: "Cobranças, lançamentos, margem de lucro e relatório financeiro", views: ["financeiro", "cobrancas"] },
  relatorios: { label: "Relatórios da equipe", desc: "Relatórios comerciais e de operação (o financeiro fica na área Financeiro)", views: ["relatorios"] },
  escola:     { label: "Escola", desc: "Alunos, turmas e presença", views: ["alunos", "presenca"] },
  equipe:     { label: "Equipe", desc: "Ficha dos funcionários", views: ["equipe"] }
};
const ALWAYS = ["hoje", "config"];                       // todo mundo abre
const ADMIN_ONLY = ["nichos"];                           // Estúdio de nichos: dono/administrador
const VIEW_AREA = {}; Object.entries(AREAS).forEach(([a, d]) => d.views.forEach(v => { VIEW_AREA[v] = a; }));

/** Nível da pessoa logada numa área: "edit" | "view" | "none". */
export function level(area) {
  if (!sync.user || !sync.role) return "edit";            // modo local ou antes de carregar o papel
  if (sync.role === "owner" || sync.role === "admin") return "edit";
  if (sync.role === "professor") return area === "escola" ? "edit" : area === "equipe" ? "view" : "none";
  const p = sync.perms;
  if (!p) return "edit";                                  // membro sem restrição definida
  return p[area] === "edit" ? "edit" : p[area] === "view" ? "view" : "none";
}
export const canView = area => level(area) !== "none";
export const canEdit = area => level(area) === "edit";
export function viewAllowed(v) {
  if (ALWAYS.includes(v)) return true;
  if (v === "hub") return !!sync.platformAdmin || !sync.user;
  if (ADMIN_ONLY.includes(v)) return !sync.user || sync.role === "owner" || sync.role === "admin" || sync.role === "";
  const a = VIEW_AREA[v]; return a ? canView(a) : true;
}
export const viewArea = v => VIEW_AREA[v] || "";

/** Mapa de permissões de um cargo (ponto de partida; o dono ajusta pessoa a pessoa). */
const full = (...a) => Object.fromEntries(a.map(x => [x, "edit"]));
const ro = (...a) => Object.fromEntries(a.map(x => [x, "view"]));
export const CARGOS = {
  gerente:            { label: "Gerente", perms: { ...full("comercial", "captacao", "campo", "campanhas", "operacao", "estoque", "relatorios"), financeiro: "view", equipe: "view" } },
  vendedor:           { label: "Vendedor(a)", perms: { ...full("comercial", "captacao", "campo"), ...ro("estoque", "relatorios") } },
  executivo_contas:   { label: "Executivo(a) de contas", perms: { ...full("comercial", "captacao"), ...ro("relatorios") } },
  representante:      { label: "Representante comercial", perms: { ...full("comercial", "captacao", "campo"), ...ro("estoque") } },
  promotor:           { label: "Promotor(a) de campo", perms: { ...full("campo"), ...ro("comercial", "estoque") } },
  motorista:          { label: "Motorista / entregador(a)", perms: { ...full("campo"), ...ro("operacao", "estoque") } },
  estoquista:         { label: "Estoquista", perms: { ...full("estoque"), ...ro("operacao") } },
  financeiro:         { label: "Financeiro", perms: { ...full("financeiro"), ...ro("comercial", "relatorios", "estoque") } },
  administrativo:     { label: "Administrativo", perms: { ...full("comercial", "operacao", "financeiro", "equipe"), ...ro("relatorios", "estoque") } },
  atendimento:        { label: "Atendimento", perms: { ...full("comercial", "operacao"), ...ro("estoque") } },
  recepcao:           { label: "Recepção", perms: { ...full("operacao", "comercial") } },
  estagiario:         { label: "Estagiário(a)", perms: { ...ro("comercial", "operacao") } },
  tecnico_manutencao: { label: "Técnico(a) de manutenção", perms: { ...full("operacao", "campo"), ...ro("estoque") } },
  tecnico:            { label: "Técnico(a) de campo", perms: { ...full("operacao", "campo"), ...ro("estoque") } },
  ti_suporte:         { label: "TI / suporte", perms: { ...full("operacao"), ...ro("comercial") } },
  desenvolvedor:      { label: "Desenvolvedor(a)", perms: { ...full("operacao"), ...ro("comercial", "relatorios") } },
  customer_success:   { label: "Sucesso do cliente", perms: { ...full("comercial", "operacao"), ...ro("relatorios") } },
  advogado:           { label: "Advogado(a)", perms: { ...full("comercial", "operacao"), ...ro("relatorios") } },
  assistente_juridico:{ label: "Assistente jurídico(a)", perms: { ...full("operacao"), ...ro("comercial") } },
  contador:           { label: "Contador(a)", perms: { ...full("financeiro", "operacao"), ...ro("comercial", "relatorios") } },
  profissional_saude: { label: "Profissional de saúde", perms: { ...full("operacao"), ...ro("comercial") } },
  cozinheiro:         { label: "Cozinha", perms: { ...full("operacao"), ...ro("estoque") } },
  garcom:             { label: "Salão / garçom", perms: { ...full("operacao") } },
  caixa:              { label: "Caixa", perms: { ...full("operacao", "estoque"), ...ro("financeiro") } },
  professor:          { label: "Professor(a)", perms: { ...full("escola") } },
  coordenacao:        { label: "Coordenação", perms: { ...full("escola", "equipe", "comercial"), ...ro("relatorios") } },
  secretaria:         { label: "Secretaria", perms: { ...full("escola", "comercial", "financeiro", "equipe") } },
  servicos_gerais:    { label: "Serviços gerais", perms: {} },
  outro:              { label: "Outro", perms: ro("comercial") }
};
const COMUM = ["gerente", "administrativo", "financeiro", "estagiario", "outro"];
/** Cargos que fazem sentido em cada nicho. Nicho sem lista própria usa os comuns + vendedor/atendimento. */
export const NICHE_CARGOS = {
  bamba:        ["representante", "promotor", "motorista", "estoquista", "vendedor", ...COMUM],
  bebidas:      ["representante", "vendedor", "promotor", "motorista", "estoquista", ...COMUM],
  restaurantes: ["cozinheiro", "garcom", "caixa", "motorista", "estoquista", "atendimento", ...COMUM],
  advocacia:    ["advogado", "assistente_juridico", "recepcao", "estagiario", "financeiro", "administrativo", "gerente", "outro"],
  contabilidade:["contador", "administrativo", "atendimento", "estagiario", "financeiro", "gerente", "outro"],
  clinicas:     ["profissional_saude", "recepcao", "atendimento", "administrativo", "financeiro", "gerente", "estagiario", "outro"],
  saas:         ["vendedor", "customer_success", "ti_suporte", "desenvolvedor", "atendimento", ...COMUM],
  beneficios:   ["executivo_contas", "vendedor", "customer_success", ...COMUM],
  escola:       ["professor", "coordenacao", "secretaria", "administrativo", "atendimento", "servicos_gerais", "financeiro", "outro"],
  reparos:      ["tecnico_manutencao", "tecnico", "atendimento", "vendedor", "estoquista", ...COMUM],
  resolvela:    ["tecnico_manutencao", "tecnico", "atendimento", "vendedor", ...COMUM]
};
export function cargosOf(nicheId) {
  const ids = NICHE_CARGOS[nicheId] || ["vendedor", "atendimento", "tecnico", ...COMUM];
  return [...new Set(ids)].filter(k => CARGOS[k]).map(k => [k, CARGOS[k].label]);
}
export const cargoLabel = k => (CARGOS[k] && CARGOS[k].label) || k || "";
export const defaultPerms = k => Object.assign(Object.fromEntries(Object.keys(AREAS).map(a => [a, "none"])), (CARGOS[k] && CARGOS[k].perms) || {});
/** Tira áreas que não existem no nicho (ex.: escola em um CRM que não é escola). */
export function areasOf(n) {
  return Object.keys(AREAS).filter(a => a !== "escola" || (n && n.students) ).filter(a => a !== "campo" || (n && n.route) || !n);
}
