import { mkdir, readdir, readFile, stat } from "node:fs/promises"
import path from "node:path"

import { AppError } from "./errors"
import { assertDocx } from "./template"

/** Pasta lida automaticamente: `modelos/` na raiz do programa (ou TEMPLATES_DIR). */
export function templatesDir(): string {
  return process.env.TEMPLATES_DIR?.trim() || path.join(/*turbopackIgnore: true*/ process.cwd(), "modelos")
}

export interface FolderTemplate {
  name: string
  size: number
  modifiedAt: string
}

/** Só .docx direto na pasta; ignora ocultos e os arquivos de trava do Word (`~$...`). */
function isTemplateName(name: string): boolean {
  return (
    /\.docx$/i.test(name) &&
    !name.startsWith(".") &&
    !name.startsWith("~$") &&
    name === path.basename(name)
  )
}

export async function listTemplates(): Promise<{ dir: string; templates: FolderTemplate[] }> {
  const dir = templatesDir()
  await mkdir(/*turbopackIgnore: true*/ dir, { recursive: true })
  const entries = await readdir(/*turbopackIgnore: true*/ dir, { withFileTypes: true })
  const templates: FolderTemplate[] = []
  for (const entry of entries) {
    if (!entry.isFile() || !isTemplateName(entry.name)) continue
    const info = await stat(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ dir, entry.name))
    templates.push({ name: entry.name, size: info.size, modifiedAt: info.mtime.toISOString() })
  }
  templates.sort((a, b) => a.name.localeCompare(b.name, "pt-BR", { numeric: true }))
  return { dir, templates }
}

/** Lê um modelo da pasta pelo nome. Rejeita caminhos (`../`) e nomes fora da regra. */
export async function readTemplate(name: string): Promise<Uint8Array> {
  if (!isTemplateName(name)) {
    throw new AppError("bad_request", "Nome de modelo inválido.")
  }
  const file = path.join(/*turbopackIgnore: true*/ templatesDir(), name)
  let bytes: Buffer
  try {
    bytes = await readFile(/*turbopackIgnore: true*/ file)
  } catch {
    throw new AppError("bad_request", "Esse modelo não está mais na pasta. Atualize a lista.", 404)
  }
  assertDocx(name, bytes)
  return bytes
}
