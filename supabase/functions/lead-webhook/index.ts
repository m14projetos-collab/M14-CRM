// M14 Plataforma — Edge Function "lead-webhook": recebe leads de fora da página de captura
// (formulário do site, n8n/Make/Zapier, RD Station, Meta Lead Ads) e cria o card no Kanban da empresa certa.
// ESQUELETO: não implantado nem testado contra serviços reais. Ver docs/supabase-passo-a-passo.md.
//
// Dois modos:
//  A) Genérico (POST JSON): header "x-m14-token: <token da campanha>" (ou ?t=<token>)
//     corpo {name, phone, email?, consent:true, extra?, extra_key?, utm?{utm_source...}}
//     Opcional e recomendado: header "x-m14-signature" = HMAC-SHA256 hex do corpo com LEAD_WEBHOOK_SECRET.
//  B) Meta Lead Ads (?src=meta): GET de verificação (hub.challenge) e POST assinado (X-Hub-Signature-256).
//     Precisa de META_APP_SECRET, META_VERIFY_TOKEN, META_PAGE_TOKEN, META_FORM_MAP e META_CONSENT_FIELD.
//
// Regra LGPD: sem consentimento explícito o lead NÃO entra (a função do banco recusa).
// Deploy: supabase functions deploy lead-webhook --no-verify-jwt   (quem chama não tem login; a segurança é o token)
import { ANON_KEY, SUPABASE_URL, hmacSha256Hex, json, safeEqual } from "../_shared/util.ts";

const SECRET = Deno.env.get("LEAD_WEBHOOK_SECRET") ?? "";
const META_APP_SECRET = Deno.env.get("META_APP_SECRET") ?? "";
const META_VERIFY_TOKEN = Deno.env.get("META_VERIFY_TOKEN") ?? "";
const META_PAGE_TOKEN = Deno.env.get("META_PAGE_TOKEN") ?? "";
const GRAPH = Deno.env.get("META_GRAPH_VERSION") ?? "";               // ex.: v23.0 — confira a versão atual na Meta
const FORM_MAP: Record<string, string> = (() => { try { return JSON.parse(Deno.env.get("META_FORM_MAP") ?? "{}"); } catch { return {}; } })(); // {"<form_id>":"<token da campanha>"}
const CONSENT_FIELD = Deno.env.get("META_CONSENT_FIELD") ?? "";       // nome da pergunta de consentimento no formulário da Meta

async function capture(token: string, lead: Record<string, unknown>) {
  const r = await fetch(SUPABASE_URL + "/rest/v1/rpc/m14_capture_lead", {
    method: "POST",
    headers: { apikey: ANON_KEY, Authorization: "Bearer " + ANON_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ p_token: token, p_lead: lead }),
  });
  const body = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, body };
}

async function handleMeta(req: Request, raw: string): Promise<Response> {
  const url = new URL(req.url);
  if (req.method === "GET") {
    const ok = url.searchParams.get("hub.mode") === "subscribe" && META_VERIFY_TOKEN && safeEqual(url.searchParams.get("hub.verify_token") ?? "", META_VERIFY_TOKEN);
    return ok ? new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200 }) : new Response("forbidden", { status: 403 });
  }
  if (!META_APP_SECRET || !META_PAGE_TOKEN || !GRAPH) return json({ error: "meta não configurada" }, 503);
  const sig = (req.headers.get("x-hub-signature-256") ?? "").replace(/^sha256=/, "");
  if (!safeEqual(sig, await hmacSha256Hex(META_APP_SECRET, raw))) return new Response("bad signature", { status: 401 });
  const body = JSON.parse(raw);
  const results: unknown[] = [];
  for (const entry of body?.entry ?? []) {
    for (const ch of entry?.changes ?? []) {
      if (ch?.field !== "leadgen") continue;
      const leadId = String(ch?.value?.leadgen_id ?? "");
      const token = FORM_MAP[String(ch?.value?.form_id ?? "")];
      if (!leadId || !token) { results.push({ leadId, skipped: "formulário sem campanha no META_FORM_MAP" }); continue; }
      const g = await fetch(`https://graph.facebook.com/${GRAPH}/${encodeURIComponent(leadId)}`, { headers: { Authorization: "Bearer " + META_PAGE_TOKEN } });
      if (!g.ok) { results.push({ leadId, error: "graph " + g.status }); continue; }
      const lead = await g.json();
      const f: Record<string, string> = {};
      for (const it of lead?.field_data ?? []) f[String(it.name)] = String((it.values ?? [])[0] ?? "");
      const consent = CONSENT_FIELD ? /^(sim|yes|true|1|aceito|concordo)/i.test(f[CONSENT_FIELD] ?? "") : false;
      results.push({ leadId, ...(await capture(token, {
        name: f.full_name || [f.first_name, f.last_name].filter(Boolean).join(" "),
        phone: f.phone_number || f.phone || "",
        email: f.email || "",
        consent,
        utm: { utm_source: "meta", utm_medium: "lead_ads", utm_campaign: String(ch?.value?.ad_id ?? "") },
      })) });
    }
  }
  return json({ ok: true, results }, 200);   // 200 sempre que a assinatura é válida, para a Meta não reenviar em loop
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204 });
  const url = new URL(req.url);
  const raw = req.method === "POST" ? await req.text() : "";
  if (url.searchParams.get("src") === "meta") return handleMeta(req, raw);
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
  if (raw.length > 20_000) return json({ error: "corpo grande demais" }, 413);

  if (SECRET) {
    const sig = req.headers.get("x-m14-signature") ?? "";
    if (!safeEqual(sig, await hmacSha256Hex(SECRET, raw))) return json({ error: "assinatura inválida" }, 401);
  }
  const token = req.headers.get("x-m14-token") ?? url.searchParams.get("t") ?? "";
  let lead: Record<string, unknown>;
  try {
    const ct = req.headers.get("content-type") ?? "";
    lead = ct.includes("application/x-www-form-urlencoded") ? Object.fromEntries(new URLSearchParams(raw)) : JSON.parse(raw);
  } catch { return json({ error: "JSON inválido" }, 400); }
  if (typeof lead.consent === "string") lead.consent = /^(true|1|sim|on)$/i.test(lead.consent);
  const r = await capture(token, lead);
  if (!r.ok) return json({ error: (r.body as any)?.message ?? "recusado" }, r.status === 400 ? 422 : r.status);
  return json(r.body, 200);
});
