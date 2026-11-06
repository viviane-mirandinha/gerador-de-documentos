import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import path from "node:path"

import { AppError } from "./errors"
import { DEFAULT_PRESETS, parsePresets, type Preset } from "./presets"

/** Arquivo das configurações: `config/predefinidos.json` na raiz do programa (ou PRESETS_FILE). */
export function presetsFile(): string {
  return (
    process.env.PRESETS_FILE?.trim() ||
    path.join(/*turbopackIgnore: true*/ process.cwd(), "config", "predefinidos.json")
  )
}

export async function readPresets(): Promise<Preset[]> {
  const file = presetsFile()
  let text: string
  try {
    text = await readFile(/*turbopackIgnore: true*/ file, "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return DEFAULT_PRESETS
    throw error
  }
  try {
    return parsePresets((JSON.parse(text) as { presets?: unknown }).presets)
  } catch {
    throw new AppError(
      "invalid_presets",
      `O arquivo de configurações está com erro: ${file}. Corrija ou apague o arquivo.`,
      500,
    )
  }
}

/** Valida e grava (arquivo temporário + renomear, para nunca ficar pela metade). */
export async function writePresets(input: unknown): Promise<Preset[]> {
  const presets = parsePresets(input)
  const file = presetsFile()
  await mkdir(/*turbopackIgnore: true*/ path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  await writeFile(/*turbopackIgnore: true*/ temp, `${JSON.stringify({ presets }, null, 2)}\n`, "utf8")
  await rename(/*turbopackIgnore: true*/ temp, file)
  return presets
}
