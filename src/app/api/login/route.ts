import { connection } from "next/server"

import {
  createSession,
  loginLockedFor,
  readAuth,
  registerLoginResult,
  SESSION_COOKIE,
  SESSION_MS,
  verifyPassword,
} from "@/lib/auth"

const NO_STORE = { "Cache-Control": "no-store" }

function cookie(value: string, maxAgeSeconds: number): string {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}`
}

export async function POST(request: Request): Promise<Response> {
  await connection()
  const locked = loginLockedFor()
  if (locked) {
    return Response.json(
      { code: "locked", message: `Muitas tentativas. Aguarde ${locked} s e tente de novo.` },
      { status: 429, headers: NO_STORE },
    )
  }

  const record = await readAuth()
  if (!record) {
    return Response.json(
      { code: "no_password", message: "Nenhuma senha configurada. Rode: pnpm senha" },
      { status: 503, headers: NO_STORE },
    )
  }

  let password = ""
  try {
    const body = (await request.json()) as { password?: unknown }
    if (typeof body.password === "string") password = body.password
  } catch {
    // corpo ilegível: conta como senha errada
  }

  const ok = password.length > 0 && password.length <= 200 && (await verifyPassword(password, record))
  registerLoginResult(ok)
  if (!ok) {
    return Response.json({ code: "wrong_password", message: "Senha incorreta." }, { status: 401, headers: NO_STORE })
  }
  return Response.json(
    { ok: true },
    { headers: { ...NO_STORE, "Set-Cookie": cookie(createSession(record), SESSION_MS / 1000) } },
  )
}

/** Sair: apaga o cookie. */
export async function DELETE(): Promise<Response> {
  return Response.json({ ok: true }, { headers: { ...NO_STORE, "Set-Cookie": cookie("", 0) } })
}
