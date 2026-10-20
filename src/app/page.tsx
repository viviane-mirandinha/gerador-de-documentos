import Link from "next/link"

import { Generator } from "@/components/generator"
import { LogoutButton } from "@/components/logout-button"
import { buttonVariants } from "@/components/ui/button"

export default function Home() {
  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:py-12">
      <header className="mb-8">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">Gerador de PDF</h1>
          <div className="flex gap-2">
            <Link href="/configuracoes" className={buttonVariants({ variant: "outline" })}>
              Configurações
            </Link>
            <LogoutButton />
          </div>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          Escolha um modelo da pasta ao lado (ou envie um .docx) com campos {"{{assim}}"}, preencha e baixe o PDF. Nada é salvo e nada
          sai desta máquina.
        </p>
      </header>
      <Generator />
    </main>
  )
}
