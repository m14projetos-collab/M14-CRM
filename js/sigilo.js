// M14 CRM — Sigilo por nicho.
// Campo com `private: true` (ex.: resumo do caso na Advocacia, observação clínica em Clínicas) aparece só na ficha:
// nunca entra em exportação de contas, relatórios, formulário público de campanha nem no texto enviado à IA.
// Nicho com `confidential: true` também não manda as observações livres da conta para a IA.
export function publicFields(n) { return (n.fields || []).filter(f => !f.private); }
export function privateKeys(n) { return (n.fields || []).filter(f => f.private).map(f => f.key); }
/** Cópia de `custom` sem os campos sigilosos (para qualquer saída compartilhada). */
export function stripPrivate(custom, n) {
  const out = Object.assign({}, custom || {});
  privateKeys(n).forEach(k => { delete out[k]; });
  return out;
}
