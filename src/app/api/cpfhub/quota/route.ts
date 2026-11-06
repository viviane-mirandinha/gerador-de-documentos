import { connection } from "next/server"

import { errorResponse } from "@/lib/api"
import { readQuota } from "@/lib/cpfhub"

/** Confere a chave salva e mostra o saldo de créditos (não gasta crédito). */
export async function GET(): Promise<Response> {
  await connection()
  try {
    return Response.json(await readQuota(), { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    return errorResponse(error)
  }
}
