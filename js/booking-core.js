// M14 CRM — cálculo de horários livres (usado pela Agenda e pela página pública agendar.html no modo local).
// No modo com banco, a mesma regra roda no servidor (m14_public_slots), que é a fonte da verdade.
export const WEEKDAYS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const BLOCKING = s => s !== "cancelado" && s !== "nao_compareceu";

export function isoDay(d) { return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
export function toMin(hhmm) { const [h, m] = String(hhmm || "0:0").split(":").map(Number); return (h || 0) * 60 + (m || 0); }
export function fromMin(m) { return String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0"); }
/** Data local "AAAA-MM-DD" + "HH:MM" → Date (fuso do navegador). */
export function localDate(day, hhmm) { const [y, mo, d] = day.split("-").map(Number); const t = toMin(hhmm); return new Date(y, mo - 1, d, Math.floor(t / 60), t % 60); }

/** Algum agendamento ativo se sobrepõe ao intervalo [start, end)? (ignora o próprio id) */
export function overlaps(appointments, start, end, ignoreId) {
  return appointments.some(a => a.id !== ignoreId && BLOCKING(a.status) && new Date(a.starts_at) < end && new Date(a.ends_at) > start);
}

/**
 * Horários livres num dia para um serviço.
 * o = { day, durationMin, availability, appointments, minNoticeH, daysAhead, now }
 */
export function freeSlots(o) {
  const now = o.now || new Date();
  const dayStart = localDate(o.day, "00:00");
  const today = localDate(isoDay(now), "00:00");
  const diffDays = Math.round((dayStart - today) / 86400000);
  if (diffDays < 0 || diffDays > (o.daysAhead ?? 30)) return [];
  const earliest = new Date(now.getTime() + (Number(o.minNoticeH) || 0) * 3600000);
  const dur = Math.max(5, Number(o.durationMin) || 60);
  const wd = dayStart.getDay();
  const out = new Set();
  (o.availability || []).filter(r => r.active !== false && Number(r.weekday) === wd).forEach(r => {
    const step = Math.max(15, Number(r.slot_min) || 60);
    for (let t = toMin(r.start_time); t + dur <= toMin(r.end_time); t += step) {
      const s = localDate(o.day, fromMin(t)), e = new Date(s.getTime() + dur * 60000);
      if (s < earliest) continue;
      if (overlaps(o.appointments || [], s, e)) continue;
      out.add(fromMin(t));
    }
  });
  return Array.from(out).sort();
}

/** Próximos dias (até daysAhead) que têm pelo menos um horário livre. */
export function openDays(o, max) {
  const now = o.now || new Date(); const out = [];
  for (let i = 0; i <= (o.daysAhead ?? 30) && out.length < (max || 14); i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    const day = isoDay(d);
    if (freeSlots(Object.assign({}, o, { day })).length) out.push(day);
  }
  return out;
}
