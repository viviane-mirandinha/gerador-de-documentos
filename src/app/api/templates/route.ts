import { connection } from "next/server"

import { errorResponse } from "@/lib/api"
import { listTemplates } from "@/lib/templates-dir"

export async function GET(): Promise<Response> {
  // Lê a pasta a cada chamada (nunca pré-renderizado nem em cache).
  await connection()
  try {
    const { dir, templates } = await listTemplates()
    return Response.json({ dir, templates }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    return errorResponse(error)
  }
}
