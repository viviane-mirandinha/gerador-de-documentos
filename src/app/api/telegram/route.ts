import { connection } from "next/server"

import { errorResponse } from "@/lib/api"
import { AppError } from "@/lib/errors"
import { buildPdf } from "@/lib/pdf-job"
import { readTelegramConfig, sendPdfToTelegram } from "@/lib/telegram"

const NO_STORE = { "Cache-Control": "no-store" }

/** Diz se o Telegram está configurado e para qual chat o envio vai (nunca devolve a sessão). */
export async function GET(): Promise<Response> {
  await connection()
  const config = await readTelegramConfig()
  return Response.json({ configured: config !== null, chat: config?.chatTitle ?? null }, { headers: NO_STORE })
}

/** Gera o PDF e o envia, com a mensagem, para o chat configurado, como o próprio usuário. */
export async function POST(request: Request): Promise<Response> {
  try {
    const config = await readTelegramConfig()
    if (!config) {
      throw new AppError("telegram_not_configured", "O Telegram ainda não foi configurado. Rode `pnpm telegram`.", 503)
    }
    const { pdf, fileName, telegramText } = await buildPdf(request)
    await sendPdfToTelegram(config, pdf, fileName, telegramText)
    return Response.json({ fileName, chat: config.chatTitle }, { headers: NO_STORE })
  } catch (error) {
    return errorResponse(error)
  }
}
