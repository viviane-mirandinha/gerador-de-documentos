import type { Metadata } from "next"

import { LoginForm } from "@/components/login-form"

export const metadata: Metadata = {
  title: "Entrar · Gerador de PDF",
}

export default function Login() {
  return (
    <main className="mx-auto w-full max-w-sm px-4 py-16">
      <h1 className="text-2xl font-semibold tracking-tight">Gerador de PDF</h1>
      <p className="mb-6 mt-1 text-sm text-muted-foreground">Acesso restrito. Digite a senha para continuar.</p>
      <LoginForm />
    </main>
  )
}
