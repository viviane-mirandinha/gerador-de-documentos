/** Datas no horário de Brasília (America/Sao_Paulo), independente do fuso do computador. */
const TIME_ZONE = "America/Sao_Paulo"

function parts(date: Date): Record<string, string> {
  const formatter = new Intl.DateTimeFormat("pt-BR", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  })
  const out: Record<string, string> = {}
  for (const part of formatter.formatToParts(date)) out[part.type] = part.value
  return out
}

const MONTHS = [
  "Janeiro",
  "Fevereiro",
  "Março",
  "Abril",
  "Maio",
  "Junho",
  "Julho",
  "Agosto",
  "Setembro",
  "Outubro",
  "Novembro",
  "Dezembro",
]

/** `13/10/2026` */
export function brasiliaDate(now = new Date()): string {
  const p = parts(now)
  return `${p.day}/${p.month}/${p.year}`
}

/** `13/10/2026 18:45` */
export function brasiliaDateTime(now = new Date()): string {
  const p = parts(now)
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`
}

/** `13 de Outubro de 2026` (mês com inicial maiúscula) */
export function brasiliaLongDate(now = new Date()): string {
  const p = parts(now)
  return `${Number(p.day)} de ${MONTHS[Number(p.month) - 1]} de ${p.year}`
}

/** `18:45` */
export function brasiliaTime(now = new Date()): string {
  const p = parts(now)
  return `${p.hour}:${p.minute}`
}
