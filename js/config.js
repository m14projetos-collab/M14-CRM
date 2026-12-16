// Conexão padrão com o banco (Supabase). A chave "publishable" é pública por desenho: só funciona com o login
// e com as regras de acesso (RLS) do banco. NUNCA coloque aqui a chave secreta/service_role.
// Só vale no site publicado (https). Em localhost e nos testes o app segue em modo local, a não ser que a conexão seja salva em Configurações.
export const DEFAULT_SB = { url: "https://yjomvwnxqinbmoqyeyre.supabase.co", key: "sb_publishable_aCmPJrOjlt_PSQQGH9WtNA_xTxD2oiJ" };
