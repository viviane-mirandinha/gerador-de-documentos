import { connection } from "next/server"

import { errorResponse } from "@/lib/api"
import { AppError } from "@/lib/errors"
import { resolveQpdf } from "@/lib/pdf-security"
import { readPdfSecurity, writePdfSecurity } from "@/lib/pdf-security-store"

const NO_STORE = { "Cache-Control": "no-store" }
const MAX_BODY_BYTES = 64 * 1024

/** Configuração da proteção dos PDFs + se o qpdf (quem aplica a proteção) está instalado. */
async function snapshot() {
  const [config, qpdf] = await Promise.all([readPdfSecurity(), resolveQpdf()])
  return { config, qpdf: qpdf ? { found: true, path: qpdf.description } : { found: false } }
}

export async function GET(): Promise<Response> {
  // Lê o arquivo a cada chamada (nunca pré-renderizado nem em cache).
  await connection()
  try {
    return Response.json(await snapshot(), { headers: NO_STORE })
  } catch (error) {
    return errorResponse(error)
  }
}

export async function PUT(request: Request): Promise<Response> {
  try {
    const text = await request.text()
    if (text.length > MAX_BODY_BYTES) {
      throw new AppError("invalid_pdf_security", "Configuração grande demais.", 413)
    }
    let body: { config?: unknown }
    try {
      body = JSON.parse(text) as { config?: unknown }
    } catch {
      throw new AppError("bad_request", "Não consegui ler o envio. Tente de novo.")
    }
    await writePdfSecurity(body.config)
    return Response.json(await snapshot(), { headers: NO_STORE })
  } catch (error) {
    return errorResponse(error)
  }
}
