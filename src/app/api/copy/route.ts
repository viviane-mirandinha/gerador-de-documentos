import { errorResponse } from "@/lib/api"
import { copyPdfToClipboard } from "@/lib/clipboard"
import { recordHistory } from "@/lib/history"
import { buildPdf } from "@/lib/pdf-job"

/** Gera o PDF e o coloca na área de transferência do computador onde o servidor roda. */
export async function POST(request: Request): Promise<Response> {
  try {
    const { pdf, fileName, document, client } = await buildPdf(request)
    const copied = await copyPdfToClipboard(pdf, fileName)
    await recordHistory({ document, client, action: "copy" })
    return Response.json({ fileName: copied }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    return errorResponse(error)
  }
}
