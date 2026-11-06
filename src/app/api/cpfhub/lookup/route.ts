import { connection } from "next/server"

import { errorResponse } from "@/lib/api"
import { LookupError, lookupCpf, readCpfHub } from "@/lib/cpfhub"
import { AppError } from "@/lib/errors"

const NO_STORE = { "Cache-Control": "no-store" }

/**
 * Consulta o CPF e devolve os dados com o que a configuração manda preencher. `provider` é "apicpf" (padrão) ou
 * "cpfhub"; a CPFHub só é consultada quando a tela pede, nunca como reserva automática.
 * Se o serviço falhar, a resposta de erro traz `fallback: true` (a tela pode oferecer a outra fonte).
 */
export async function POST(request: Request): Promise<Response> {
  await connection()
  try {
    let body: { cpf?: unknown; provider?: unknown }
    try {
      body = (await request.json()) as { cpf?: unknown; provider?: unknown }
    } catch {
      throw new AppError("bad_request", "Não consegui ler o envio. Tente de novo.")
    }
    if (typeof body.cpf !== "string") throw new AppError("bad_request", "Digite o CPF antes de buscar.")
    if (body.provider !== undefined && body.provider !== "apicpf" && body.provider !== "cpfhub") {
      throw new AppError("bad_request", "Fonte de consulta desconhecida.")
    }
    const result = await lookupCpf(body.cpf, body.provider ?? "apicpf")
    const config = await readCpfHub()
    return Response.json({ ...result, mapping: config.mapping, labels: config.labels }, { headers: NO_STORE })
  } catch (error) {
    if (error instanceof LookupError) {
      console.error(`[gerador-pdf] ${error.code}`)
      return Response.json({ code: error.code, message: error.message, fallback: error.fallback }, { status: error.status })
    }
    return errorResponse(error)
  }
}
