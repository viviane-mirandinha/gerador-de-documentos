import type { Metadata } from "next"
import Link from "next/link"

import { HealthPanel } from "@/components/health-panel"

export const metadata: Metadata = {
  title: "Saúde · Gerador de PDF",
}

export default function Saude() {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8 sm:py-12">
      <header className="mb-8">
        <Link href="/" className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
          ← Voltar ao gerador
        </Link>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight">Saúde do programa</h1>
      </header>
      <HealthPanel />
    </main>
  )
}
