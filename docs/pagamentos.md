# Cobranças e pagamentos no M14 CRM

## Como funciona hoje (sem provedor)
- **Mensalidade:** gera N parcelas mensais (dia de vencimento 1 a 28) ligadas por `series_id`.
- **Cobrança avulsa:** serviço, produto, taxa.
- **Como o cliente paga:** link de pagamento colado (banco, Asaas, Mercado Pago etc.) ou **Pix copia e cola** gerado no app com a chave Pix do negócio e o valor (padrão BR Code do Banco Central, testado contra o exemplo oficial).
- **Régua:** lembrete 3 dias antes, no dia, 1 e 5 dias após o vencimento. O app mostra a fila do dia; cada envio abre o WhatsApp com a mensagem pronta (você confirma) e fica registrado.
- **Baixa:** manual, com valor, data e número da NFS-e. Recibo opcional pelo WhatsApp.

## Fase 2: boleto e Pix com baixa automática (Asaas)
Pré-requisitos: conta Asaas **do negócio** (escola, Redilar), banco Supabase configurado e migração 02 aplicada.

1. Supabase > Edge Functions > Secrets: `ASAAS_API_KEY` (chave da conta do negócio), `ASAAS_BASE` (`https://api-sandbox.asaas.com/v3` para teste, `https://api.asaas.com/v3` em produção), `ASAAS_WEBHOOK_TOKEN` (texto aleatório longo).
2. Publicar as funções: `supabase functions deploy asaas-cobrar` e `supabase functions deploy asaas-webhook --no-verify-jwt`.
3. No Asaas: criar webhook de cobranças apontando para `https://<projeto>.supabase.co/functions/v1/asaas-webhook` com o mesmo token.
4. Testar todo o fluxo no sandbox antes de produção.

Segurança: a chave do Asaas nunca vai para o navegador. O webhook valida o cabeçalho `asaas-access-token`, grava cada evento em `m14_payment_events` (idempotência: evento repetido é ignorado) e só então atualiza `m14_charges`.

Status: as duas funções são **rascunho**. A lógica do webhook foi testada com chamadas simuladas; nenhuma das duas foi executada contra o Asaas real.

Limitação atual: um projeto Supabase guarda uma chave Asaas. Com várias empresas no mesmo banco (fase 2 multiempresa), a chave de cada organização vai para o Supabase Vault.
