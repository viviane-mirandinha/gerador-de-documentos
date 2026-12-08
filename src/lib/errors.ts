export type ErrorCode =
  | "bad_request"
  | "invalid_file"
  | "file_too_large"
  | "no_fields"
  | "unsupported_tags"
  | "template_syntax"
  | "no_converter"
  | "convert_timeout"
  | "convert_failed"
  | "clipboard_unavailable"
  | "invalid_presets"
  | "invalid_pdf_security"
  | "no_qpdf"
  | "pdf_security_failed"
  | "no_ghostscript"
  | "raster_failed"
  | "telegram_not_configured"
  | "telegram_failed"
  | "invalid_destinations"
  | "invalid_automation"
  | "invalid_cpfhub"
  | "cpf_lookup"
  | "internal"

/** Erro com mensagem já pronta para mostrar na tela (sem dados do usuário). */
export class AppError extends Error {
  readonly code: ErrorCode
  readonly status: number
  /** Código técnico (ex.: o do Telegram). Só a página de saúde o mostra. */
  detail?: string

  constructor(code: ErrorCode, message: string, status = 400) {
    super(message)
    this.name = "AppError"
    this.code = code
    this.status = status
  }
}
