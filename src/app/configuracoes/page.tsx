import type { Metadata } from "next"
import Link from "next/link"

import { AutomationSettings } from "@/components/automation-settings"
import { CpfHubSettings } from "@/components/cpfhub-settings"
import { PdfSecuritySettings } from "@/components/pdf-security-settings"
import { PresetsSettings } from "@/components/presets-settings"
import { TelegramSettings } from "@/components/telegram-settings"

export const metadata: Metadata = {
  title: "Configurações · Gerador de PDF",
}

export default function Configuracoes() {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8 sm:py-12">
      <header className="mb-8">
        <Link href="/" className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
          ← Voltar ao gerador
        </Link>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight">Configurações</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Ficam salvas só nesta máquina, na pasta <span className="font-mono">config/</span>.
        </p>
      </header>
      <div className="space-y-6">
        <PdfSecuritySettings />
        <PresetsSettings />
        <CpfHubSettings />
        <TelegramSettings />
        <AutomationSettings />
      </div>
    </main>
  )
}
