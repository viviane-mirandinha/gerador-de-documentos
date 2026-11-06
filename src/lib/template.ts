import Docxtemplater from "docxtemplater"
import PizZip from "pizzip"

import { AppError } from "./errors"
import { toField, type TemplateField } from "./fields"
import { formatValue } from "./format"

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024
/** Limite do conteúdo descompactado, para barrar "bomba de zip". */
const MAX_UNCOMPRESSED_BYTES = 200 * 1024 * 1024

const DELIMITERS = { start: "{{", end: "}}" } as const
const TAG_REGEX = /\{\{([^{}]*)\}\}/g

/** Confere extensão, tamanho e assinatura ZIP (`PK\x03\x04`). */
export function assertDocx(fileName: string, bytes: Uint8Array): void {
  if (!/\.docx$/i.test(fileName)) {
    throw new AppError("invalid_file", "O arquivo precisa ser um modelo do Word (.docx).")
  }
  if (bytes.length > MAX_UPLOAD_BYTES) {
    throw new AppError("file_too_large", "O arquivo passa de 20 MB. Use um modelo menor.", 413)
  }
  const isZip =
    bytes.length > 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  if (!isZip) {
    throw new AppError(
      "invalid_file",
      "Este arquivo não é um .docx válido (talvez seja um .doc antigo renomeado). Abra no Word e salve como .docx.",
    )
  }
}

function openZip(bytes: Uint8Array): PizZip {
  let zip: PizZip
  try {
    zip = new PizZip(bytes)
  } catch {
    throw new AppError("invalid_file", "Não consegui abrir o arquivo: o .docx parece corrompido.")
  }
  if (!zip.file("word/document.xml")) {
    throw new AppError(
      "invalid_file",
      "O arquivo é um ZIP, mas não é um documento do Word (.docx).",
    )
  }
  let total = 0
  for (const entry of Object.values(zip.files)) {
    const data = (entry as unknown as { _data?: { uncompressedSize?: number } })._data
    total += data?.uncompressedSize ?? 0
  }
  if (total > MAX_UNCOMPRESSED_BYTES) {
    throw new AppError("invalid_file", "O conteúdo do arquivo é grande demais para ser processado.")
  }
  return zip
}

interface DocxtemplaterErrorLike {
  properties?: {
    id?: string
    explanation?: string
    xtag?: string
    context?: string
    file?: string
    errors?: DocxtemplaterErrorLike[]
  }
}

/** Traduz o erro do docxtemplater para uma frase que diga qual tag está errada. */
function describeSyntaxError(error: unknown): AppError {
  const root = error as DocxtemplaterErrorLike
  const list = root.properties?.errors?.length ? root.properties.errors : [root]
  const messages: string[] = []
  for (const item of list) {
    const p = item.properties
    if (!p) continue
    const where = p.context ? ` perto de “${p.context.trim().slice(0, 60)}”` : ""
    switch (p.id) {
      case "unclosed_tag":
        messages.push(
          `Tag sem fechamento${p.xtag ? ` “{{${p.xtag}”` : ""}${where}. Falta o “}}”.`,
        )
        break
      case "unopened_tag":
        messages.push(`Há um “}}” sem o “{{” correspondente${where}.`)
        break
      case "duplicate_open_tag":
        messages.push(`Há um “{{” aberto dentro de outra tag${where}. Verifique se falta um “}}”.`)
        break
      case "duplicate_close_tag":
        messages.push(`Há um “}}” a mais${where}.`)
        break
      case "unclosed_loop":
      case "unopened_loop":
      case "closing_tag_does_not_match_opening_tag":
        messages.push("O modelo usa listas ou condicionais ({{#...}}), que não são suportadas.")
        break
      default:
        messages.push(p.explanation ?? "Há uma tag inválida no modelo.")
    }
  }
  const unique = [...new Set(messages)]
  const text = unique.length
    ? unique.slice(0, 3).join(" ")
    : "O modelo tem uma tag {{campo}} com erro. Revise as chaves no Word."
  return new AppError("template_syntax", `Erro no modelo: ${text}`, 422)
}

function buildDoc(zip: PizZip, values?: Record<string, string>): Docxtemplater {
  const data = values
  try {
    return new Docxtemplater(zip, {
      delimiters: { ...DELIMITERS },
      paragraphLoop: true,
      linebreaks: true,
      nullGetter: () => "",
      // Busca literal pelo nome: evita `constructor`, `__proto__` etc.
      parser: (tag: string) => ({
        get: () =>
          data && Object.prototype.hasOwnProperty.call(data, tag) ? data[tag] : "",
      }),
    })
  } catch (error) {
    throw describeSyntaxError(error)
  }
}

/** Lista os campos `{{...}}` do modelo, sem repetir, na ordem em que aparecem. */
export function extractFields(bytes: Uint8Array): TemplateField[] {
  const zip = openZip(bytes)
  const doc = buildDoc(zip)

  const names: string[] = []
  const seen = new Set<string>()
  const files = Object.keys((doc as unknown as { compiled: Record<string, unknown> }).compiled)
  // Corpo primeiro; cabeçalhos/rodapés depois.
  files.sort((a, b) => Number(b === "word/document.xml") - Number(a === "word/document.xml"))
  for (const file of files) {
    const text = doc.getFullText(file)
    for (const match of text.matchAll(TAG_REGEX)) {
      const name = match[1].trim()
      if (!name || seen.has(name)) continue
      seen.add(name)
      names.push(name)
    }
  }

  const unsupported = names.find((n) => /^[#/^@%&!]/.test(n))
  if (unsupported) {
    throw new AppError(
      "unsupported_tags",
      `O modelo usa “{{${unsupported}}}”, que é lista ou condicional. Por enquanto só campos simples, como {{nome}}, são suportados.`,
      422,
    )
  }
  if (names.length === 0) {
    throw new AppError(
      "no_fields",
      "Não encontrei nenhum campo no modelo. Escreva os campos no Word entre chaves duplas, por exemplo {{nome_completo}}.",
      422,
    )
  }
  return names.map(toField)
}

/** Aplica a formatação de cada tipo e substitui os campos. Devolve o .docx preenchido. */
export function renderDocx(
  bytes: Uint8Array,
  rawValues: Record<string, string>,
): { docx: Buffer; fields: TemplateField[] } {
  const fields = extractFields(bytes)
  const values: Record<string, string> = Object.create(null)
  for (const field of fields) {
    const raw = rawValues[field.name]
    values[field.name] = typeof raw === "string" ? formatValue(field.type, raw).text : ""
  }

  const zip = openZip(bytes)
  const doc = buildDoc(zip, values)
  try {
    doc.render()
  } catch (error) {
    throw describeSyntaxError(error)
  }
  const docx = doc.getZip().generate({ type: "nodebuffer", compression: "DEFLATE" })
  return { docx, fields }
}
