import { connection } from "next/server"

import { errorResponse } from "@/lib/api"
import { AppError } from "@/lib/errors"
import { buildPdf } from "@/lib/pdf-job"
import { recordHistory } from "@/lib/history"
import { readTelegramConfig, sendPdfToTelegram } from "@/lib/telegram"
import { readDestinations, saveAccessHash } from "@/lib/telegram-store"

const NO_STORE = { "Cache-Control": "no-store" }

/** Diz se o Telegram está configurado e quais botões de envio existem (nunca devolve a sessão). */
export async function GET(): Promise<Response> {
  await connection()
  try {
    const config = await readTelegramConfig()
    const destinations = config ? await readDestinations(config) : []
    return Response.json(
      {
        configured: config !== null,
        destinations: destinations.map(({ id, label, color, chat }) => ({ id, label, color, chat: chat.title })),
      },
      { headers: NO_STORE },
    )
  } catch (error) {
    return errorResponse(error)
  }
}

/** Gera o PDF e o envia, com a mensagem, para o destino `?destination=<id>`, como o próprio usuário. */
export async function POST(request: Request): Promise<Response> {
  try {
    const config = await readTelegramConfig()
    if (!config) {
      throw new AppError("telegram_not_configured", "O Telegram ainda não foi configurado. Rode `pnpm telegram`.", 503)
    }
    const id = new URL(request.url).searchParams.get("destination") ?? ""
    const destination = (await readDestinations(config)).find((d) => d.id === id)
    if (!destination) {
      throw new AppError("bad_request", "Esse destino não existe mais. Atualize a página.", 404)
    }
    const { pdf, fileName, telegramText, document, client } = await buildPdf(request)
    const sent = await sendPdfToTelegram(config, destination.chat, pdf, fileName, telegramText)
    await saveAccessHash(destination.id, sent.accessHash)
    await recordHistory({ document, client, action: "telegram", destination: destination.label })
    return Response.json(
      { fileName, label: destination.label, chat: destination.chat.title, destination: destination.id, messageId: sent.messageId },
      { headers: NO_STORE },
    )
  } catch (error) {
    return errorResponse(error)
  }
}
