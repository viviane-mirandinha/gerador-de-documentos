import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import path from "node:path"

import { AppError } from "./errors"
import {
  DEFAULT_PDF_SECURITY,
  generateOwnerPassword,
  parsePdfSecurity,
  type PdfSecurityConfig,
} from "./pdf-security-policy"

/** Arquivo da proteção: `config/seguranca-pdf.json` na raiz do programa (ou PDF_SECURITY_FILE). */
export function pdfSecurityFile(): string {
  return (
    process.env.PDF_SECURITY_FILE?.trim() ||
    path.join(/*turbopackIgnore: true*/ process.cwd(), "config", "seguranca-pdf.json")
  )
}

/**
 * Lê a configuração. Na primeira vez, sorteia a senha de dono e grava, para ela não mudar depois.
 */
export async function readPdfSecurity(): Promise<PdfSecurityConfig> {
  const file = pdfSecurityFile()
  let raw: string
  try {
    raw = await readFile(/*turbopackIgnore: true*/ file, "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    const config: PdfSecurityConfig = { ...DEFAULT_PDF_SECURITY, ownerPassword: generateOwnerPassword() }
    // Se não der para gravar agora, o PDF sai protegido com esta senha e a tela tenta gravar de novo.
    await writePdfSecurity(config).catch(() => undefined)
    return config
  }
  try {
    return parsePdfSecurity(JSON.parse(raw))
  } catch {
    throw new AppError(
      "invalid_pdf_security",
      `O arquivo da proteção do PDF está com erro: ${file}. Corrija ou apague o arquivo.`,
      500,
    )
  }
}

/** Valida e grava (arquivo temporário + renomear, para nunca ficar pela metade). */
export async function writePdfSecurity(input: unknown): Promise<PdfSecurityConfig> {
  const config = parsePdfSecurity(input)
  const file = pdfSecurityFile()
  await mkdir(/*turbopackIgnore: true*/ path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  await writeFile(/*turbopackIgnore: true*/ temp, `${JSON.stringify(config, null, 2)}\n`, "utf8")
  await rename(/*turbopackIgnore: true*/ temp, file)
  return config
}
