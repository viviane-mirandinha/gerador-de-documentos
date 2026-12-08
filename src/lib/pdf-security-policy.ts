import { AppError } from "./errors"

// Regras da proteção dos PDFs: tipos, padrões e validação. Sem `node:*` de propósito, para a tela de
// configurações poder usar o mesmo código do servidor (como `presets.ts`).

/** Proteção aplicada a todo PDF gerado: senha de dono + achatamento das anotações. */
export interface PdfSecurityConfig {
  /** Liga a proteção. Desligada, o PDF sai como o Word/LibreOffice gerou. */
  enabled: boolean
  /** Senha de dono: é ela que libera editar, copiar, anotar e montar o PDF. */
  ownerPassword: string
  /** Senha de abertura. Vazia (o padrão) = o PDF abre sem pedir senha. */
  userPassword: string
  /** Deixa imprimir. Desligada, a impressão fica bloqueada. */
  allowPrinting: boolean
  /** Achata anotações e campos no conteúdo da página. */
  flatten: boolean
}

/** Menor senha que o qpdf aceita com criptografia de 256 bits. */
export const MIN_PASSWORD_LENGTH = 6
export const MAX_PASSWORD_LENGTH = 128
/** Tamanho da senha de dono sorteada. */
const OWNER_PASSWORD_LENGTH = 24
/** Letras e números, sem os que se confundem (0/O, 1/l/I). */
const OWNER_PASSWORD_ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"

/** Ajustes de fábrica, sem a senha de dono (que é sorteada e guardada no arquivo). */
export const DEFAULT_PDF_SECURITY: Omit<PdfSecurityConfig, "ownerPassword"> = {
  enabled: true,
  userPassword: "",
  allowPrinting: true,
  flatten: true,
}

/**
 * Sorteia uma senha de dono de 24 letras e números. Usa o gerador seguro do sistema (o mesmo no Node
 * e no navegador), então quem precisa guardar a senha pode anotá-la.
 */
export function generateOwnerPassword(): string {
  const bytes = new Uint8Array(OWNER_PASSWORD_LENGTH)
  globalThis.crypto.getRandomValues(bytes)
  let password = ""
  for (const byte of bytes) password += OWNER_PASSWORD_ALPHABET[byte % OWNER_PASSWORD_ALPHABET.length]
  return password
}

function text(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback
}

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback
}

function invalid(message: string): never {
  throw new AppError("invalid_pdf_security", message)
}

/** Confere e normaliza a configuração vinda do arquivo ou da tela. */
export function parsePdfSecurity(input: unknown): PdfSecurityConfig {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    invalid("Configuração da proteção do PDF inválida.")
  }
  const raw = input as Record<string, unknown>
  const config: PdfSecurityConfig = {
    enabled: flag(raw.enabled, DEFAULT_PDF_SECURITY.enabled),
    ownerPassword: text(raw.ownerPassword, ""),
    userPassword: text(raw.userPassword, DEFAULT_PDF_SECURITY.userPassword),
    allowPrinting: flag(raw.allowPrinting, DEFAULT_PDF_SECURITY.allowPrinting),
    flatten: flag(raw.flatten, DEFAULT_PDF_SECURITY.flatten),
  }
  // Desligada, a senha não é usada: não adianta reclamar dela.
  if (!config.enabled) return config
  if (config.ownerPassword.length < MIN_PASSWORD_LENGTH) {
    invalid(`A senha de dono precisa ter pelo menos ${MIN_PASSWORD_LENGTH} caracteres (com a proteção ligada).`)
  }
  if (config.ownerPassword.length > MAX_PASSWORD_LENGTH) {
    invalid(`A senha de dono passa de ${MAX_PASSWORD_LENGTH} caracteres.`)
  }
  if (config.userPassword.length > 0 && config.userPassword.length < MIN_PASSWORD_LENGTH) {
    invalid(`A senha de abertura, quando usada, precisa ter pelo menos ${MIN_PASSWORD_LENGTH} caracteres.`)
  }
  if (config.userPassword.length > MAX_PASSWORD_LENGTH) {
    invalid(`A senha de abertura passa de ${MAX_PASSWORD_LENGTH} caracteres.`)
  }
  // Com as duas iguais, quem abrisse o PDF viraria "dono" e poderia editar: a proteção não valeria nada.
  if (config.userPassword && config.userPassword === config.ownerPassword) {
    invalid("A senha de abertura não pode ser igual à senha de dono.")
  }
  return config
}
