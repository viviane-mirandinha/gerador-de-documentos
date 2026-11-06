import { nearAny, near, tokenize } from "./words"
import { brasiliaDate, brasiliaDateTime, brasiliaLongDate, brasiliaTime } from "./brasilia"

/** Valor que o app preenche sozinho (horário de Brasília). */
export type AutoFill = "date" | "datetime" | "longdate" | "time"

export interface DateNameInfo {
  /** O nome parece ser de uma data (inclui `data_nascimento`, que NÃO é preenchida sozinha). */
  isDate: boolean
  /** Preenchimento automático óbvio, quando o nome indica "agora/hoje". */
  autoFill: AutoFill | null
}

const NOT_DATE = new Set(["dado", "dados", "database", "datacenter"])
const FILLERS = ["por", "de", "do", "da", "em", "e", "a", "o"]
const EXTENSO = ["extenso", "extensa", "escrita", "escrito"]
const HORA = ["hora", "horas", "horario", "hr", "hs", "time", "tempo"]
const AGORA = ["hoje", "agora", "atual", "corrente", "now", "today"]
/** Datas que significam "o dia em que o documento é feito": podem ir preenchidas com hoje. */
const TODAY_LIKE = [
  "emissao",
  "geracao",
  "documento",
  "assinatura",
  "contrato",
  "elaboracao",
  "criacao",
  "carimbo",
]

type Part = "extenso" | "hora" | "today" | "filler" | "other"

function classify(token: string): Part {
  if (nearAny(token, FILLERS) && token.length <= 3) return "filler"
  if (nearAny(token, EXTENSO)) return "extenso"
  if (nearAny(token, HORA)) return "hora"
  if (nearAny(token, AGORA) || nearAny(token, TODAY_LIKE)) return "today"
  // Palavras coladas ("porextenso", "ehora"): tira um conectivo do começo e tenta de novo.
  for (const filler of FILLERS) {
    if (token.length > filler.length + 2 && token.startsWith(filler)) {
      const rest = classify(token.slice(filler.length))
      if (rest !== "other" && rest !== "filler") return rest
    }
  }
  return "other"
}

/** Descobre se o nome é de data e, quando for "hoje/agora", qual valor preencher. */
export function inspectDateName(name: string): DateNameInfo {
  const tokens = tokenize(name)
  if (tokens.length === 0) return { isDate: false, autoFill: null }
  const first = tokens[0]

  // `hoje` / `agora` sozinhos.
  if (tokens.length === 1 && nearAny(first, AGORA) && first.length >= 3) {
    return { isDate: true, autoFill: first.startsWith("ag") || first === "now" ? "datetime" : "date" }
  }
  // `hora` sozinho: só o horário.
  if (tokens.length === 1 && first.length >= 3 && nearAny(first, HORA)) {
    return { isDate: false, autoFill: "time" }
  }

  let rest: string[]
  if (NOT_DATE.has(first)) return { isDate: false, autoFill: null }
  if (first.startsWith("data") || first.startsWith("date")) {
    // "dataextenso" (colado) ou "data" / "date".
    const glued = first.slice(4)
    rest = glued ? [glued, ...tokens.slice(1)] : tokens.slice(1)
  } else if (near(first, "data") || first === "dta" || first === "dt") {
    rest = tokens.slice(1)
  } else {
    return { isDate: false, autoFill: null }
  }

  const parts = rest.map(classify)
  if (parts.includes("other")) return { isDate: true, autoFill: null } // ex.: data_nascimento
  const hasExtenso = parts.includes("extenso")
  const hasHora = parts.includes("hora")
  const autoFill: AutoFill = hasExtenso ? "longdate" : hasHora ? "datetime" : "date"
  return { isDate: true, autoFill }
}

export function autoFillValue(kind: AutoFill, now = new Date()): string {
  switch (kind) {
    case "date":
      return brasiliaDate(now)
    case "datetime":
      return brasiliaDateTime(now)
    case "longdate":
      return brasiliaLongDate(now)
    case "time":
      return brasiliaTime(now)
  }
}
