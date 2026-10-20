import { AppError } from "./errors"
import { assertDocx, MAX_UPLOAD_BYTES } from "./template"
import { readTemplate } from "./templates-dir"

export function errorResponse(error: unknown): Response {
  if (error instanceof AppError) {
    // Só o código aparece no log: nunca valores dos campos.
    console.error(`[gerador-pdf] ${error.code}`)
    return Response.json({ code: error.code, message: error.message }, { status: error.status })
  }
  console.error("[gerador-pdf] internal", error instanceof Error ? error.name : typeof error)
  return Response.json(
    { code: "internal", message: "Algo deu errado no servidor. Tente de novo." },
    { status: 500 },
  )
}

/** Lê o multipart e devolve o .docx já validado: enviado (`file`) ou da pasta (`template`). */
export async function readSource(
  request: Request,
): Promise<{ name: string; bytes: Uint8Array; form: FormData }> {
  const declared = Number(request.headers.get("content-length") ?? 0)
  if (declared > MAX_UPLOAD_BYTES + 1024 * 1024) {
    throw new AppError("file_too_large", "O arquivo passa de 20 MB. Use um modelo menor.", 413)
  }
  let form: FormData
  try {
    form = await request.formData()
  } catch {
    throw new AppError("bad_request", "Não consegui ler o envio. Tente de novo.")
  }
  const template = form.get("template")
  if (typeof template === "string" && template) {
    return { name: template, bytes: await readTemplate(template), form }
  }
  const file = form.get("file")
  if (!(file instanceof File)) {
    throw new AppError("bad_request", "Nenhum arquivo foi enviado.")
  }
  const bytes = new Uint8Array(await file.arrayBuffer())
  assertDocx(file.name, bytes)
  return { name: file.name, bytes, form }
}
