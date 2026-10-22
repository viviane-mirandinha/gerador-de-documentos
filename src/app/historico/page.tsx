import type { Metadata } from "next"
import Link from "next/link"

import { HistoryList } from "@/components/history-list"

export const metadata: Metadata = {
  title: "Histórico · Gerador de PDF",
}

export default function Historico() {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8 sm:py-12">
      <header className="mb-8">
        <Link href="/" className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
          ← Voltar ao gerador
        </Link>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight">Histórico</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Fica só nesta máquina, em <span className="font-mono">config/historico.json</span>.
        </p>
      </header>
      <HistoryList />
    </main>
  )
}
