import { randomUUID } from "node:crypto"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import PizZip from "pizzip"

import { readAuth } from "./auth"
import { automationStatus } from "./automation"
import { readAutomation } from "./automation-config"
import { convertDocxToPdfWithInfo, findConverters } from "./converter"
import { AppError } from "./errors"
import { resolveGhostscript } from "./pdf-raster"
import { resolveQpdf } from "./pdf-security"
import type { PdfSecurityConfig } from "./pdf-security-policy"
import { readPdfSecurity } from "./pdf-security-store"
import { checkTelegram, readTelegramConfig } from "./telegram"
import { readDestinations } from "./telegram-store"
import { listTemplates, templatesDir } from "./templates-dir"

export type HealthStatus = "ok" | "warn" | "error"

export interface HealthCheck {
  id: "pdf" | "qpdf" | "ghostscript" | "templates" | "config" | "password" | "telegram" | "automation"
  title: string
  status: HealthStatus
  /** Uma linha: o que está acontecendo. */
  summary: string
  /** O que exatamente deu errado, com o que o programa tentou. */
  detail?: string
  /** O que fazer para resolver. */
  fix?: string
}

/** Explica um erro de arquivo (código do Windows/Node) em português. */
export function describeFsError(error: unknown): string {
  const code = (error as NodeJS.ErrnoException)?.code
  const reason: Record<string, string> = {
    EACCES: "o Windows negou o acesso (sem permissão nessa pasta)",
    EPERM: "o Windows negou a operação (sem permissão, ou o arquivo está em uso por outro programa)",
    ENOSPC: "o disco está cheio",
    EROFS: "a pasta é somente leitura",
    ENOENT: "o caminho não existe",
    EBUSY: "o arquivo está em uso por outro programa",
    EMFILE: "arquivos abertos demais",
  }
  const text = code ? (reason[code] ?? "erro do sistema de arquivos") : "erro do sistema de arquivos"
  return `${text} (código ${code ?? "desconhecido"})`
}

function configDir(): string {
  return path.join(/*turbopackIgnore: true*/ process.cwd(), "config")
}

const KIND_LABEL = { word: "Microsoft Word", libreoffice: "LibreOffice" } as const

async function checkConverters(): Promise<HealthCheck> {
  const title = "Conversão para PDF"
  const only = process.env.CONVERTER?.trim()
  try {
    const found = await findConverters()
    if (found.length === 0) {
      const sofficePath = process.env.SOFFICE_PATH?.trim()
      return {
        id: "pdf",
        title,
        status: "error",
        summary: "Não encontrei o Word nem o LibreOffice.",
        detail: [
          "Procurei: o Microsoft Word instalado, a variável SOFFICE_PATH, o comando soffice no PATH e as pastas padrão do LibreOffice (C:\\Program Files\\LibreOffice e C:\\Program Files (x86)\\LibreOffice).",
          sofficePath ? `SOFFICE_PATH está definida como "${sofficePath}", mas esse arquivo não existe.` : "",
          only ? `A variável CONVERTER=${only} limita a procura a um só programa.` : "",
        ]
          .filter(Boolean)
          .join(" "),
        fix: "Instale o LibreOffice (grátis, libreoffice.org/download) ou o Microsoft Word, e reinicie o programa. Se o LibreOffice estiver em outra pasta, defina SOFFICE_PATH com o caminho do soffice.exe.",
      }
    }
    return {
      id: "pdf",
      title,
      status: "ok",
      summary: `Encontrado: ${found.map((c) => c.label).join(" e ")}.`,
      detail: `Ordem de uso: ${found.map((c) => c.label).join(", depois ")}. Use "Testar conversão" para confirmar que gera o PDF de verdade.`,
    }
  } catch (error) {
    return {
      id: "pdf",
      title,
      status: "error",
      summary: "Falhou a procura pelo Word/LibreOffice.",
      detail: error instanceof Error ? error.message : "Erro desconhecido.",
    }
  }
}

async function checkTemplates(): Promise<HealthCheck> {
  const title = "Pasta de modelos"
  const dir = templatesDir()
  try {
    const { templates } = await listTemplates()
    if (templates.length === 0) {
      return {
        id: "templates",
        title,
        status: "warn",
        summary: "A pasta está vazia.",
        detail: `Pasta: ${dir}`,
        fix: "Coloque os modelos .docx nessa pasta e clique em Atualizar na tela principal.",
      }
    }
    return { id: "templates", title, status: "ok", summary: `${templates.length} modelo(s) em ${dir}.` }
  } catch (error) {
    return {
      id: "templates",
      title,
      status: "error",
      summary: "Não consegui ler a pasta de modelos.",
      detail: `Pasta: ${dir}. Motivo: ${describeFsError(error)}.`,
      fix: "Confira se a pasta existe e se você tem permissão nela. Se mudou o local, ajuste TEMPLATES_DIR.",
    }
  }
}

async function checkConfig(): Promise<HealthCheck> {
  const title = "Pasta de configurações"
  const dir = configDir()
  const probe = path.join(/*turbopackIgnore: true*/ dir, `.saude-${randomUUID()}.tmp`)
  try {
    await mkdir(/*turbopackIgnore: true*/ dir, { recursive: true })
    await writeFile(/*turbopackIgnore: true*/ probe, "ok", "utf8")
    const back = await readFile(/*turbopackIgnore: true*/ probe, "utf8")
    await rm(/*turbopackIgnore: true*/ probe, { force: true })
    if (back !== "ok") throw new Error("leitura diferente da gravação")
    return { id: "config", title, status: "ok", summary: `Consigo gravar e ler em ${dir}.` }
  } catch (error) {
    await rm(/*turbopackIgnore: true*/ probe, { force: true }).catch(() => undefined)
    return {
      id: "config",
      title,
      status: "error",
      summary: "Não consigo gravar na pasta de configurações.",
      detail: `Pasta: ${dir}. Motivo: ${describeFsError(error)}. Sem isso, predefinidos, destinos do Telegram, histórico e a senha não são salvos.`,
      fix: "Libere a permissão de escrita nessa pasta (propriedades → segurança), libere espaço no disco ou feche programas que usem os arquivos dela.",
    }
  }
}

async function checkPassword(): Promise<HealthCheck> {
  const title = "Senha do programa"
  const record = await readAuth()
  if (record) return { id: "password", title, status: "ok", summary: "Senha configurada." }
  return {
    id: "password",
    title,
    status: "error",
    summary: "Não há senha válida: o programa fica trancado.",
    detail: "O arquivo da senha não existe, está vazio ou está ilegível.",
    fix: "Rode `pnpm senha` no terminal para definir a senha de novo.",
  }
}

async function checkTelegramConfigured(): Promise<HealthCheck> {
  const title = "Telegram"
  const config = await readTelegramConfig()
  if (!config) {
    return {
      id: "telegram",
      title,
      status: "warn",
      summary: "Não configurado (só necessário para enviar pelo Telegram).",
      fix: "Rode `pnpm telegram` no terminal e entre com o telefone e o código.",
    }
  }
  try {
    const destinations = await readDestinations(config)
    return {
      id: "telegram",
      title,
      status: "ok",
      summary: `Sessão gravada e ${destinations.length} botão(ões) de envio. Use "Verificar Telegram" para testar a conexão.`,
    }
  } catch (error) {
    return {
      id: "telegram",
      title,
      status: "error",
      summary: "O arquivo de destinos do Telegram está com erro.",
      detail: error instanceof AppError ? error.message : "Não consegui ler o arquivo.",
      fix: "Corrija ou apague config/destinos-telegram.json e crie os botões de novo em Configurações.",
    }
  }
}

async function checkAutomation(): Promise<HealthCheck> {
  const title = "Documento automático"
  const config = await readAutomation()
  if (!config.enabled) {
    return { id: "automation", title, status: "ok", summary: "Desligado (Configurações → Documento automático)." }
  }
  const { status, detail, events } = automationStatus()
  const last = events.find((e) => e.level !== "ok")
  if (status === "listening" && !detail) {
    return {
      id: "automation",
      title,
      status: "ok",
      summary: `Escutando "${config.chat?.title ?? "?"}".`,
      detail: last ? `Último aviso: ${last.text}` : undefined,
    }
  }
  if (status === "error") {
    return {
      id: "automation",
      title,
      status: "error",
      summary: "A escuta do Telegram não está funcionando.",
      detail,
      fix: "Confira a internet e o login do Telegram (página de saúde → Verificar Telegram). O app tenta reconectar sozinho a cada minuto; ao salvar as configurações ele tenta na hora.",
    }
  }
  return {
    id: "automation",
    title,
    status: "warn",
    summary: status === "off" ? "Ligado nas configurações, mas a escuta ainda não começou." : "Conectando ao Telegram…",
    detail,
    fix: status === "off" ? "Reinicie o programa ou salve as configurações do documento automático de novo." : undefined,
  }
}

async function checkPdfSecurity(): Promise<HealthCheck> {
  const title = "Proteção do PDF (qpdf)"
  let config: PdfSecurityConfig
  try {
    config = await readPdfSecurity()
  } catch (error) {
    return {
      id: "qpdf",
      title,
      status: "error",
      summary: "Não consegui ler a configuração da proteção do PDF.",
      detail: error instanceof AppError ? error.message : undefined,
      fix: "Corrija ou apague o arquivo config/seguranca-pdf.json (ou desligue a proteção em Configurações → Proteção do PDF).",
    }
  }
  if (!config.enabled) {
    return { id: "qpdf", title, status: "ok", summary: "Desligada: os PDFs saem como o conversor gerou." }
  }
  const qpdf = await resolveQpdf()
  if (!qpdf) {
    return {
      id: "qpdf",
      title,
      status: "error",
      summary: "A proteção está ligada, mas o qpdf não está instalado — os PDFs não serão gerados.",
      fix: "Instale com `winget install QPDF.QPDF` (Windows), `brew install qpdf` (macOS) ou `sudo apt install qpdf` (Linux) e abra o programa de novo. Para gerar sem proteção, desligue em Configurações → Proteção do PDF.",
    }
  }
  return {
    id: "qpdf",
    title,
    status: "ok",
    summary: "Senha de dono aplicada a todo PDF gerado.",
    detail: `qpdf: ${qpdf.description}`,
  }
}

/** O Ghostscript só é usado quando a rasterização é marcada na revisão: faltar não impede gerar PDF. */
async function checkGhostscript(): Promise<HealthCheck> {
  const title = "Rasterização (Ghostscript)"
  const gs = await resolveGhostscript()
  if (!gs) {
    return {
      id: "ghostscript",
      title,
      status: "warn",
      summary: "Não encontrado (só é necessário para entregar o PDF como imagem).",
      detail: "Procurei a variável GS_PATH, os comandos gswin64c, gswin32c e gs no PATH e a pasta padrão do Windows (C:\\Program Files\\gs).",
      fix: "Baixe em https://ghostscript.com/releases/gsdnld.html (no Windows ele não está no winget), `brew install ghostscript` (macOS) ou `sudo apt install ghostscript` (Linux). Se já instalou, abra o programa de novo ou defina GS_PATH com o caminho do gswin64c (ou do gs).",
    }
  }
  return {
    id: "ghostscript",
    title,
    status: "ok",
    summary: "Pronto para transformar o PDF em imagem quando você marcar essa opção na revisão.",
    detail: `Ghostscript: ${gs.description}`,
  }
}

/** Verificações rápidas (sem abrir o Word nem a rede). */
export async function quickChecks(): Promise<HealthCheck[]> {
  return Promise.all([
    checkConverters(),
    checkTemplates(),
    checkConfig(),
    checkPassword(),
    checkPdfSecurity(),
    checkGhostscript(),
    checkTelegramConfigured(),
    checkAutomation(),
  ])
}

/** Um .docx mínimo, só com um parágrafo, para testar a conversão de ponta a ponta. */
function minimalDocx(): Buffer {
  const zip = new PizZip()
  zip.file(
    "[Content_Types].xml",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  )
  zip.file(
    "_rels/.rels",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  )
  zip.file(
    "word/document.xml",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Teste de conversão do Gerador de PDF</w:t></w:r></w:p></w:body></w:document>',
  )
  return zip.generate({ type: "nodebuffer", compression: "DEFLATE" })
}

/** Converte de verdade um documento de teste e diz quanto levou e quem converteu. */
export async function testPdfConversion(): Promise<HealthCheck> {
  const title = "Teste de conversão para PDF"
  const started = Date.now()
  try {
    const { pdf, used } = await convertDocxToPdfWithInfo(minimalDocx())
    const seconds = ((Date.now() - started) / 1000).toFixed(1)
    if (pdf.subarray(0, 4).toString("latin1") !== "%PDF") {
      return {
        id: "pdf",
        title,
        status: "error",
        summary: "O programa respondeu, mas o arquivo gerado não é um PDF.",
        detail: `Convertido por ${KIND_LABEL[used]} em ${seconds} s, mas o resultado não começa com %PDF.`,
        fix: "Reinstale ou repare o programa de conversão e tente de novo.",
      }
    }
    return {
      id: "pdf",
      title,
      status: "ok",
      summary: `PDF gerado em ${seconds} s por ${KIND_LABEL[used]} (${Math.round(pdf.length / 1024)} KB).`,
    }
  } catch (error) {
    if (error instanceof AppError) {
      const hints: Record<string, string> = {
        no_converter: "Instale o LibreOffice ou o Microsoft Word.",
        convert_timeout:
          "Feche janelas do Word/LibreOffice que estejam abertas com mensagens pendentes (como recuperar documento) e tente de novo.",
        convert_failed:
          "Feche o Word/LibreOffice, confira se abrem normalmente fora do programa (licença vencida ou primeiro uso pedindo uma ação) e tente de novo.",
      }
      return {
        id: "pdf",
        title,
        status: "error",
        summary: "A conversão de teste falhou.",
        detail: `${error.message} (código ${error.code})`,
        fix: hints[error.code],
      }
    }
    return {
      id: "pdf",
      title,
      status: "error",
      summary: "A conversão de teste falhou por um erro inesperado.",
      detail: error instanceof Error ? `${error.name}: ${error.message}` : "Erro desconhecido.",
    }
  }
}

/** Conecta de verdade no Telegram com a sessão guardada. */
export async function testTelegram(): Promise<HealthCheck> {
  const title = "Conexão com o Telegram"
  const config = await readTelegramConfig()
  if (!config) {
    return {
      id: "telegram",
      title,
      status: "warn",
      summary: "Telegram não configurado.",
      fix: "Rode `pnpm telegram` no terminal e entre com o telefone e o código.",
    }
  }
  const started = Date.now()
  try {
    const me = await checkTelegram(config)
    return {
      id: "telegram",
      title,
      status: "ok",
      summary: `Conectado como ${me.name}${me.username ? ` (@${me.username})` : ""} em ${((Date.now() - started) / 1000).toFixed(1)} s.`,
    }
  } catch (error) {
    const fix =
      error instanceof AppError && /sessão do Telegram expirou/.test(error.message)
        ? "Rode `pnpm telegram` no terminal para entrar de novo (o login anterior foi encerrado pelo Telegram ou nos aparelhos conectados)."
        : error instanceof AppError && /Sem conexão/.test(error.message)
          ? "Confira a internet. Se usa VPN ou antivírus com firewall, libere este programa."
          : "Tente de novo em instantes. Se persistir, rode `pnpm telegram` para entrar de novo."
    return {
      id: "telegram",
      title,
      status: "error",
      summary: error instanceof AppError ? error.message : "Não consegui conectar ao Telegram.",
      detail: error instanceof AppError && error.detail ? `Código técnico: ${error.detail}` : undefined,
      fix,
    }
  }
}
