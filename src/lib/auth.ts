import { createHmac, scrypt, timingSafeEqual } from "node:crypto"
import { readFile } from "node:fs/promises"
import path from "node:path"

/** Cookie de sessão: `<expira em ms>.<assinatura HMAC>`. */
export const SESSION_COOKIE = "gerador_sessao"
export const SESSION_MS = 12 * 60 * 60 * 1000

// Mesmos parâmetros de scripts/definir-senha.mjs.
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }
const KEY_LENGTH = 32

export interface AuthRecord {
  salt: string
  hash: string
}

/** Arquivo com o sal e o hash da senha (a senha em si nunca é gravada): `config/.idx-7c41e9.dat` ou AUTH_FILE. */
export function authFile(): string {
  return (
    process.env.AUTH_FILE?.trim() ||
    path.join(/*turbopackIgnore: true*/ process.cwd(), "config", ".idx-7c41e9.dat")
  )
}

/** Devolve o registro da senha, ou null se não existir/estiver ilegível (o app então fica trancado). */
export async function readAuth(): Promise<AuthRecord | null> {
  try {
    const data = JSON.parse(await readFile(/*turbopackIgnore: true*/ authFile(), "utf8")) as Partial<AuthRecord>
    if (typeof data.salt === "string" && typeof data.hash === "string" && data.salt && data.hash) {
      return { salt: data.salt, hash: data.hash }
    }
  } catch {
    // sem arquivo ou com erro: trancado
  }
  return null
}

export function hashPassword(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize("NFKC"), Buffer.from(salt, "hex"), KEY_LENGTH, SCRYPT, (error, key) =>
      error ? reject(error) : resolve(key),
    )
  })
}

export async function verifyPassword(password: string, record: AuthRecord): Promise<boolean> {
  const expected = Buffer.from(record.hash, "hex")
  const actual = await hashPassword(password, record.salt)
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

function sign(expires: string, record: AuthRecord): string {
  return createHmac("sha256", Buffer.from(record.hash, "hex")).update(`sessao.${expires}`).digest("hex")
}

export function createSession(record: AuthRecord, now = Date.now()): string {
  const expires = String(now + SESSION_MS)
  return `${expires}.${sign(expires, record)}`
}

/** Trocar a senha muda o hash e, com isso, derruba todas as sessões antigas. */
export function verifySession(token: string | undefined, record: AuthRecord, now = Date.now()): boolean {
  if (!token) return false
  const [expires, signature] = token.split(".")
  if (!expires || !signature || !/^\d+$/.test(expires) || Number(expires) < now) return false
  const expected = Buffer.from(sign(expires, record))
  const actual = Buffer.from(signature)
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

// Freio contra tentativa e erro: 5 erros seguidos travam o login por 1 minuto.
const MAX_FAILS = 5
const LOCK_MS = 60_000
const globalState = globalThis as typeof globalThis & { __loginFails?: { count: number; until: number } }

export function loginLockedFor(now = Date.now()): number {
  const state = globalState.__loginFails
  return state && state.until > now ? Math.ceil((state.until - now) / 1000) : 0
}

export function registerLoginResult(ok: boolean, now = Date.now()): void {
  if (ok) {
    globalState.__loginFails = undefined
    return
  }
  const count = (globalState.__loginFails?.count ?? 0) + 1
  globalState.__loginFails = count >= MAX_FAILS ? { count: 0, until: now + LOCK_MS } : { count, until: 0 }
}
