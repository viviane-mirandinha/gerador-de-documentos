import { errorResponse, readSource } from "@/lib/api"
import { warmUpWord } from "@/lib/word-worker"
import { extractFields } from "@/lib/template"

export async function POST(request: Request): Promise<Response> {
  try {
    const { name, bytes } = await readSource(request)
    const fields = extractFields(bytes)
    // O usuário vai preencher e revisar: abre o Word agora para a prévia não esperar por ele.
    warmUpWord()
    return Response.json({ fileName: name, fields }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    return errorResponse(error)
  }
}
