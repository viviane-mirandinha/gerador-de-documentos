import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import path from "node:path"

import { AppError } from "./errors"
import { parseDestinations, type Destination } from "./telegram-destinations"
import type { TelegramConfig } from "./telegram"

/** Destinos de envio (nome, cor e chat de cada botão): `config/destinos-telegram.json` ou TELEGRAM_DESTINATIONS_FILE. */
export function destinationsFile(): string {
  return (
    process.env.TELEGRAM_DESTINATIONS_FILE?.trim() ||
    path.join(/*turbopackIgnore: true*/ process.cwd(), "config", "destinos-telegram.json")
  )
}

/**
 * Lê os destinos. Se o arquivo ainda não existe e a configuração antiga tinha um chat único,
 * ele aparece como um destino só, para o envio continuar funcionando.
 */
export async function readDestinations(config?: TelegramConfig | null): Promise<Destination[]> {
  const file = destinationsFile()
  let text: string
  try {
    text = await readFile(/*turbopackIgnore: true*/ file, "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    if (config?.chatId && config.chatTitle) {
      return [
        {
          id: "padrao",
          label: config.chatTitle.slice(0, 30),
          color: "azul",
          chat: {
            id: config.chatId,
            title: config.chatTitle,
            kind: config.chatId === "me" ? "saved" : "group",
            username: config.username,
          },
        },
      ]
    }
    return []
  }
  try {
    return parseDestinations((JSON.parse(text) as { destinations?: unknown }).destinations)
  } catch {
    throw new AppError(
      "invalid_destinations",
      `O arquivo de destinos do Telegram está com erro: ${file}. Corrija ou apague o arquivo.`,
      500,
    )
  }
}

/** Valida e grava (arquivo temporário + renomear, para nunca ficar pela metade). */
export async function writeDestinations(input: unknown): Promise<Destination[]> {
  const destinations = parseDestinations(input)
  const file = destinationsFile()
  await mkdir(/*turbopackIgnore: true*/ path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  await writeFile(/*turbopackIgnore: true*/ temp, `${JSON.stringify({ destinations }, null, 2)}\n`, "utf8")
  await rename(/*turbopackIgnore: true*/ temp, file)
  return destinations
}

/** Guarda a chave de acesso nova de um destino (achada quando o envio precisou procurar o chat). */
export async function saveAccessHash(destinationId: string, accessHash: string | undefined): Promise<void> {
  if (!accessHash) return
  try {
    const current = await readDestinations()
    const target = current.find((d) => d.id === destinationId)
    if (!target || target.chat.accessHash === accessHash) return
    target.chat = { ...target.chat, accessHash }
    await writeDestinations(current)
  } catch {
    // Só uma otimização: o envio já deu certo, o próximo apenas procura o chat de novo.
  }
}
