import type { FieldType } from "./fields"

export interface FormatResult {
  /** Texto que vai para o documento. */
  text: string
  /** Falso quando o valor digitado não pôde ser formatado (sai como foi digitado). */
  valid: boolean
}

const ok = (text: string): FormatResult => ({ text, valid: true })
const invalid = (text: string): FormatResult => ({ text, valid: false })

/**
 * Campo de data é texto livre (o usuário pode inserir data, data e hora ou por extenso).
 * Só converte o formato ISO ("2026-10-13") para dd/mm/aaaa; o resto sai como digitado.
 */
export function formatDate(raw: string): FormatResult {
  const value = raw.trim()
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (iso) return ok(`${iso[3]}/${iso[2]}/${iso[1]}`)
  return ok(value)
}

/** Aceita "1234,56", "1.234,56", "1234.56", "R$ 1.234,56". Saída: "R$ 1.234,56". */
export function formatCurrency(raw: string): FormatResult {
  const original = raw.trim()
  if (!original) return ok("")
  let s = original.replace(/^R\$\s*/i, "").replace(/\s+/g, "")
  if (!/^\d[\d.,]*$/.test(s)) return invalid(original)

  if (s.includes(",")) {
    // Vírgula é o decimal; pontos são milhar.
    const parts = s.split(",")
    if (parts.length !== 2 || !/^\d{1,2}$/.test(parts[1])) return invalid(original)
    if (!/^\d{1,3}(\.\d{3})+$|^\d+$/.test(parts[0])) return invalid(original)
    s = `${parts[0].replace(/\./g, "")}.${parts[1]}`
  } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
    // "1.234" ou "1.234.567": pontos de milhar.
    s = s.replace(/\./g, "")
  } else if (/^\d+(\.\d{1,2})?$/.test(s)) {
    // "1234" ou "1234.5": ponto decimal.
  } else {
    return invalid(original)
  }

  const [intPart, decPart = ""] = s.split(".")
  const cents = decPart.padEnd(2, "0")
  const withThousands = intPart.replace(/^0+(?=\d)/, "").replace(/\B(?=(\d{3})+(?!\d))/g, ".")
  return ok(`R$ ${withThousands},${cents}`)
}

function digitsOnly(raw: string): string {
  return raw.replace(/\D/g, "")
}

export function formatCpf(raw: string): FormatResult {
  const original = raw.trim()
  if (!original) return ok("")
  const d = digitsOnly(original)
  if (d.length !== 11) return invalid(original)
  return ok(`${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`)
}

export function formatCnpj(raw: string): FormatResult {
  const original = raw.trim()
  if (!original) return ok("")
  const d = digitsOnly(original)
  if (d.length !== 14) return invalid(original)
  return ok(
    `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`,
  )
}

/** Aplica a formatação do tipo. Texto livre só tem espaços das pontas removidos. */
export function formatValue(type: FieldType, raw: string): FormatResult {
  switch (type) {
    case "date":
      return formatDate(raw)
    case "currency":
      return formatCurrency(raw)
    case "cpf":
      return formatCpf(raw)
    case "cnpj":
      return formatCnpj(raw)
    case "textarea":
      return ok(raw.replace(/\r\n?/g, "\n").trim())
    default:
      return ok(raw.trim())
  }
}
