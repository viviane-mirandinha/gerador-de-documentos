import { connection } from "next/server"

import { errorResponse } from "@/lib/api"
import { automationStatus, startAutomation } from "@/lib/automation"
import { readAutomation, writeAutomation } from "@/lib/automation-config"
import { AppError } from "@/lib/errors"
import { readTelegramConfig } from "@/lib/telegram"

const NO_STORE = { "Cache-Control": "no-store" }
const MAX_BODY_BYTES = 16 * 1024

async function snapshot() {
  const telegram = await readTelegramConfig()
  return { configured: telegram !== null, config: await readAutomation(), ...automationStatus() }
}

/** Configuração do documento automático e o estado da escuta. */
export async function GET(): Promise<Response> {
  await connection()
  try {
    return Response.json(await snapshot(), { headers: NO_STORE })
  } catch (error) {
    return errorResponse(error)
  }
}

/** Salva a configuração e religa (ou desliga) a escuta na hora. */
export async function PUT(request: Request): Promise<Response> {
  try {
    const text = await request.text()
    if (text.length > MAX_BODY_BYTES) throw new AppError("invalid_automation", "Configuração grande demais.", 413)
    let body: unknown
    try {
      body = JSON.parse(text)
    } catch {
      throw new AppError("bad_request", "Não consegui ler o envio. Tente de novo.")
    }
    const saved = await writeAutomation(body)
    if (saved.enabled && !(await readTelegramConfig())) {
      throw new AppError("telegram_not_configured", "O Telegram ainda não foi configurado. Rode `pnpm telegram`.", 503)
    }
    await startAutomation()
    return Response.json(await snapshot(), { headers: NO_STORE })
  } catch (error) {
    return errorResponse(error)
  }
}
