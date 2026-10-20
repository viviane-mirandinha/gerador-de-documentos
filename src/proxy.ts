import { NextResponse, type NextRequest } from "next/server"

import { readAuth, SESSION_COOKIE, verifySession } from "@/lib/auth"

/** Porteiro: nada do app (páginas e APIs) abre sem a sessão assinada. Sem senha configurada, tudo fica trancado. */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl
  if (pathname === "/login" || pathname === "/api/login") return NextResponse.next()

  const record = await readAuth()
  if (record && verifySession(request.cookies.get(SESSION_COOKIE)?.value, record)) {
    return NextResponse.next()
  }

  if (pathname.startsWith("/api/")) {
    return Response.json({ code: "unauthorized", message: "Entre com a senha para continuar." }, { status: 401 })
  }
  return NextResponse.redirect(new URL("/login", request.url))
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
}
