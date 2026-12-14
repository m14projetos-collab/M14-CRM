// M14 CRM — marca (white-label): cor e logo por empresa, com contraste garantido (WCAG 2.1, texto normal ≥ 4,5:1).
// Sem dependências: usado pelo app, pela página de captura e pela de agendamento.

export const HEX = /^#[0-9a-fA-F]{6}$/;
const MIN = 4.5;

function rgb(hex) { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function toHex(c) { return "#" + c.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("").toUpperCase(); }
/** Luminância relativa (WCAG). */
export function luminance(hex) {
  const [r, g, b] = rgb(hex).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** Razão de contraste entre duas cores (1 a 21). */
export function contrast(a, b) { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
/** Mistura a com b (t = 0 → a, t = 1 → b). */
export function mix(a, b, t) { const x = rgb(a), y = rgb(b); return toHex(x.map((v, i) => v + (y[i] - v) * t)); }
/** Escurece (ou clareia) a cor em passos até ter contraste ≥ 4,5 com o fundo. */
export function ensureContrast(color, bg, toward) {
  let c = color, i = 0;
  while (contrast(c, bg) < MIN && i < 40) { c = mix(color, toward, ++i * 0.025); }
  return c;
}

/** Tokens da marca para o tema claro ou escuro.
 *  brand: cor de fundo do botão principal (com texto brandInk legível); brandText: cor da marca para texto sobre a superfície;
 *  brandSoft: fundo suave (item ativo do menu); adjusted: true se a cor precisou ser ajustada para ficar legível. */
export function brandTokens(color, mode) {
  const base = HEX.test(color || "") ? color.toUpperCase() : "#15181E";
  const dark = mode === "dark";
  const surface = dark ? "#191C21" : "#FFFFFF";
  let brand = base, ink = "#FFFFFF";
  if (contrast(base, "#FFFFFF") >= MIN) ink = "#FFFFFF";
  else if (contrast(base, "#111318") >= MIN) ink = "#111318";
  else brand = ensureContrast(base, "#FFFFFF", "#000000");
  const brandText = dark ? ensureContrast(base, surface, "#FFFFFF") : ensureContrast(base, surface, "#000000");
  return {
    brand, brandInk: ink, brandHover: mix(brand, ink === "#FFFFFF" ? "#000000" : "#FFFFFF", 0.14),
    brandText, brandSoft: mix(base, surface, dark ? 0.82 : 0.9),
    ratio: Math.round(contrast(brand, ink) * 10) / 10, adjusted: brand !== base
  };
}

/** Aplica a marca nas variáveis CSS do documento. */
export function applyBrand(color, mode, root) {
  const t = brandTokens(color, mode);
  const s = (root || document.documentElement).style;
  s.setProperty("--brand", t.brand); s.setProperty("--brand-ink", t.brandInk); s.setProperty("--brand-hover", t.brandHover);
  s.setProperty("--brand-text", t.brandText); s.setProperty("--brand-soft", t.brandSoft);
  return t;
}

/** Logo aceito: data URL png, jpeg ou webp, até ~150 KB (o banco recusa acima de 200 mil caracteres). */
export function validLogo(v) { return !v || (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length <= 200000); }

/** Lê um arquivo de imagem, reduz para no máximo 256 px e devolve data URL (webp ou png). */
export function readLogo(file) {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\/(png|jpeg|webp)$/.test(file.type)) return reject(new Error("Use uma imagem PNG, JPG ou WebP."));
    if (file.size > 3 * 1024 * 1024) return reject(new Error("Imagem acima de 3 MB."));
    const url = URL.createObjectURL(file); const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 256 / Math.max(img.width, img.height));
      const cv = document.createElement("canvas"); cv.width = Math.max(1, Math.round(img.width * k)); cv.height = Math.max(1, Math.round(img.height * k));
      cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height); URL.revokeObjectURL(url);
      let out = cv.toDataURL("image/webp", 0.86);
      if (!/^data:image\/webp/.test(out)) out = cv.toDataURL("image/png");
      if (!validLogo(out)) return reject(new Error("Logo grande demais depois de reduzido. Use uma imagem mais simples."));
      resolve(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Não foi possível ler a imagem.")); };
    img.src = url;
  });
}
