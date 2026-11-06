import type { Metadata } from "next"

import "./globals.css"

export const metadata: Metadata = {
  title: "Gerador de PDF",
  description: "Preenche um modelo .docx e gera um PDF, tudo na sua máquina.",
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="pt-BR" className="dark h-full antialiased">
      <body className="min-h-full">{children}</body>
    </html>
  )
}
