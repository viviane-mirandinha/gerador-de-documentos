import { readSource } from "./api"
import { convertDocxToPdf } from "./converter"
import { AppError } from "./errors"
import { buildPdfFileName, buildTelegramText, resolvePicks } from "./filename"
import { renderDocx } from "./template"

function parseValues(raw: FormDataEntryValue | null): Record<string, string> {
  if (typeof raw !== "string") throw new AppError("bad_request", "Valores dos campos ausentes.")
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new AppError("bad_request", "Valores dos campos inválidos.")
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new AppError("bad_request", "Valores dos campos inválidos.")
  }
  const values: Record<string, string> = {}
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value === "string") values[key] = value
  }
  return values
}

/** Lê o pedido (modelo + valores), preenche e converte. Usado por "baixar" e "copiar". */
export async function buildPdf(request: Request): Promise<{ pdf: Buffer; fileName: string; telegramText: string; document: string; client: string }> {
  const { name, bytes, form } = await readSource(request)
  const values = parseValues(form.get("values"))
  const { docx, fields } = renderDocx(bytes, values)
  // Escolha manual do campo (vazia = "nenhum"; ausente = automático).
  const pick = (key: string): string | null | undefined => {
    const raw = form.get(key)
    if (typeof raw !== "string") return undefined
    return raw === "" ? null : raw
  }
  const picks = { nameField: pick("nameField"), cpfField: pick("cpfField") }
  const pdf = await convertDocxToPdf(docx)
  const clientField = resolvePicks(fields, values, picks).client
  return {
    pdf,
    document: name.replace(/\.docx$/i, "").trim(),
    client: clientField ? (values[clientField.name] ?? "").trim().replace(/\s+/g, " ") : "",
    fileName: buildPdfFileName(name, fields, values, picks),
    telegramText: buildTelegramText(name, fields, values, picks),
  }
}
