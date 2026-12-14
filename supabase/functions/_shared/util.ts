// M14 Plataforma — utilidades das Edge Functions (Deno). Sem segredos aqui: tudo vem de Deno.env.
export const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
export const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
export const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function json(data: unknown, status = 200, extra: HeadersInit = {}): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", ...cors(), ...extra } });
}

// CORS: só o site do app (defina APP_ORIGIN, ex.: https://m14projetos-collab.github.io). Sem APP_ORIGIN, nega navegador.
export function cors(): HeadersInit {
  const origin = Deno.env.get("APP_ORIGIN") ?? "";
  return origin
    ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-m14-token", "Access-Control-Allow-Methods": "POST, OPTIONS", Vary: "Origin" }
    : {};
}

export function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

// PostgREST com a chave de serviço (ignora RLS): use só depois de validar quem está pedindo.
export function restService(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(SUPABASE_URL + "/rest/v1/" + path, {
    ...init,
    headers: { apikey: SERVICE_KEY, Authorization: "Bearer " + SERVICE_KEY, "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
}

// PostgREST como o usuário logado (respeita RLS: só enxerga a própria empresa).
export function restAsUser(jwt: string, path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(SUPABASE_URL + "/rest/v1/" + path, {
    ...init,
    headers: { apikey: ANON_KEY, Authorization: "Bearer " + jwt, "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
}

export function bearer(req: Request): string {
  const h = req.headers.get("authorization") ?? "";
  return h.toLowerCase().startsWith("bearer ") ? h.slice(7).trim() : "";
}

// Telefone brasileiro em E.164 sem "+": 55 + DDD + número. Retorna "" se não parecer válido.
export function phoneBR(raw: string): string {
  let d = String(raw ?? "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if ((d.length === 10 || d.length === 11) && !d.startsWith("55")) d = "55" + d;
  return /^55\d{10,11}$/.test(d) ? d : "";
}

export async function hmacSha256Hex(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return Array.from(new Uint8Array(sig), b => b.toString(16).padStart(2, "0")).join("");
}
