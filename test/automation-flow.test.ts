import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { makeDocx } from "./helpers/make-docx"

// O fluxo inteiro do documento automático, sem rede: o Telegram e o conversor de PDF são trocados por
// simulações; o resto (leitura da mensagem, modelo, preenchimento, histórico) é o código de verdade.
const sent: { chat: unknown; fileName: string; caption: string }[] = []
const notices: string[] = []
const deleted: number[] = []
const toasts: { title: string; body: string }[] = []
const order: string[] = []
let nextMessageId = 100
let failDelete = false
let onMessage: ((m: { chatId: string; id: number; text: string; out: boolean; hasFile: boolean }) => void) | null = null

vi.mock("@/lib/telegram", async () => {
  const actual = await vi.importActual<typeof import("@/lib/telegram")>("@/lib/telegram")
  return {
    ...actual,
    startListening: async (_config: unknown, handler: typeof onMessage) => {
      onMessage = handler
      return "777"
    },
    stopListening: async () => undefined,
    isListening: () => true,
    sendPdfToTelegram: async (_c: unknown, chat: unknown, _pdf: Buffer, fileName: string, caption: string) => {
      order.push("enviar")
      sent.push({ chat, fileName, caption })
      return { messageId: nextMessageId++ }
    },
    deleteSentMessage: async (_c: unknown, _chat: unknown, messageId: number) => {
      order.push("apagar")
      if (failDelete) throw new Error("não deu")
      deleted.push(messageId)
    },
    sendTextToTelegram: async (_c: unknown, _chat: unknown, text: string) => {
      notices.push(text)
      return { messageId: 2 }
    },
  }
})
// A consulta de CPF também é simulada (nada de rede): `lookupImpl` diz o que a apicpf responde.
const lookups: { cpf: string; provider: string }[] = []
let lookupImpl: (cpf: string) => Promise<string> = async () => {
  throw new Error("consulta não simulada")
}
vi.mock("@/lib/cpfhub", async () => {
  const actual = await vi.importActual<typeof import("@/lib/cpfhub")>("@/lib/cpfhub")
  return {
    ...actual,
    lookupCpf: async (cpf: string, provider: string) => {
      lookups.push({ cpf, provider })
      return { data: { name: await lookupImpl(cpf) }, provider }
    },
  }
})
vi.mock("@/lib/converter", () => ({ convertDocxToPdf: async () => Buffer.from("%PDF-simulado") }))
// A proteção do PDF (qpdf) não faz parte deste fluxo: entra só no PDF de verdade, na hora de entregar.
vi.mock("@/lib/pdf-security", () => ({ protectPdf: async (pdf: Buffer) => pdf }))
vi.mock("@/lib/notify", () => ({
  notifyWindows: async (title: string, body: string) => {
    toasts.push({ title, body })
  },
}))

const SAMPLE = `NAME: Marcia Campos
CPF : 52998224725
Location: AMARAL GAMA|CDM:JUREMA
Ph: 011996006249
Line 1 number: 203101
NOTE: MARCIA ZENDRON DE CAMPOS

Termo`

describe("documento automático (fluxo)", () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "auto-flow-"))
    await mkdir(path.join(dir, "modelos"))
    await writeFile(
      path.join(dir, "modelos", "confidencialidade.docx"),
      makeDocx([
        "{{data_por_extenso}}",
        "{{nome_cliente}} {{cpf_cliente}}",
        "{{nome_agente}} {{data_e_hora}}",
      ]),
    )
    await writeFile(path.join(dir, "tg.dat"), JSON.stringify({ apiId: 1, apiHash: "x", session: "y" }))
    await writeFile(
      path.join(dir, "auto.json"),
      JSON.stringify({
        enabled: true,
        chat: { id: "-1001234", title: "Equipe", kind: "group" },
        agent: "Gabriel Carneiro de Oliveira",
        template: "confidencialidade.docx",
        lookupName: false,
      }),
    )
    Object.assign(process.env, {
      TEMPLATES_DIR: path.join(dir, "modelos"),
      TELEGRAM_FILE: path.join(dir, "tg.dat"),
      AUTOMATION_FILE: path.join(dir, "auto.json"),
      HISTORY_FILE: path.join(dir, "historico.json"),
    })
    sent.length = 0
    notices.length = 0
    deleted.length = 0
    toasts.length = 0
    order.length = 0
    lookups.length = 0
    lookupImpl = async () => {
      throw new Error("consulta não simulada")
    }
    nextMessageId = 100
    failDelete = false
    onMessage = null
    // O estado do módulo mora no globalThis: zera entre os testes.
    delete (globalThis as { __automation?: unknown }).__automation
    vi.resetModules()
  })

  afterEach(async () => {
    const { stopAutomation } = await import("@/lib/automation")
    await stopAutomation()
    for (const key of ["TEMPLATES_DIR", "TELEGRAM_FILE", "AUTOMATION_FILE", "HISTORY_FILE"]) delete process.env[key]
    await rm(dir, { recursive: true, force: true })
  })

  const settle = () => new Promise((resolve) => setTimeout(resolve, 150))

  it("mensagem com termo, nome e CPF no chat escolhido gera e envia o PDF", async () => {
    const { startAutomation, automationStatus } = await import("@/lib/automation")
    await startAutomation()
    expect(automationStatus().status).toBe("listening")

    onMessage?.({ chatId: "-1001234", id: 10, text: SAMPLE, out: false, hasFile: false })
    await settle()

    expect(sent).toHaveLength(1)
    expect(sent[0].caption).toBe("confidencialidade - Marcia Zendron de Campos - Gabriel Carneiro de Oliveira")
    expect(sent[0].fileName).toBe("confidencialidade-marcia-zendron-de-campos-52998224725.pdf")
    expect(sent[0].chat).toMatchObject({ id: "-1001234" })
    expect(notices).toEqual([])
    expect(toasts).toEqual([
      { title: "Documento automático enviado", body: "Marcia Zendron de Campos · Gabriel Carneiro de Oliveira" },
    ])

    const { readHistory } = await import("@/lib/history")
    expect(await readHistory()).toMatchObject([
      { document: "confidencialidade", client: "Marcia Zendron de Campos", action: "telegram", destination: "Automático - Equipe" },
    ])
  })

  it("palavra e dados em mensagens separadas também geram, uma vez só", async () => {
    const { startAutomation } = await import("@/lib/automation")
    await startAutomation()
    onMessage?.({ chatId: "-1001234", id: 1, text: "NAME: Ana Souza\nCPF: 52998224725", out: false, hasFile: false })
    onMessage?.({ chatId: "-1001234", id: 2, text: "termo", out: false, hasFile: false })
    onMessage?.({ chatId: "-1001234", id: 2, text: "termo", out: false, hasFile: false }) // entrega repetida
    await settle()
    expect(sent).toHaveLength(1)
    expect(sent[0].caption).toContain("Ana Souza")
  })

  it("ignora outros chats, arquivos e os próprios avisos", async () => {
    const { startAutomation } = await import("@/lib/automation")
    await startAutomation()
    onMessage?.({ chatId: "-999", id: 1, text: SAMPLE, out: false, hasFile: false })
    onMessage?.({ chatId: "-1001234", id: 2, text: SAMPLE, out: true, hasFile: true })
    onMessage?.({ chatId: "-1001234", id: 3, text: `[Gerador] ${SAMPLE}`, out: true, hasFile: false })
    await settle()
    expect(sent).toHaveLength(0)
    expect(notices).toHaveLength(0)
  })

  it("CPF inválido: não gera e o aviso vai para as Mensagens salvas depois de 1 minuto", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] })
    try {
      const { startAutomation } = await import("@/lib/automation")
      await startAutomation()
      onMessage?.({ chatId: "-1001234", id: 1, text: "NAME: Ana Souza\nCPF: 52998224724\ntermo", out: false, hasFile: false })
      await vi.advanceTimersByTimeAsync(75_000)
      await vi.waitFor(() => expect(notices).toHaveLength(1))
      expect(sent).toHaveLength(0)
      expect(notices[0]).toMatch(/^\[Gerador\].*inválido/)
    } finally {
      vi.useRealTimers()
    }
  })

  const LOG = `[29-Oct-26 10:07 AM] Line 2: NAME: Djalma Isao Makino
CPF : 52998224725
Location:
Age: 18021966
Ph: 011989659778
Line 1 number: 203102
NOTE:`

  it("agente chega depois do documento: refaz com o agente, do mesmo cliente, e apaga o anterior", async () => {
    const { startAutomation } = await import("@/lib/automation")
    await startAutomation()
    onMessage?.({ chatId: "-1001234", id: 1, text: LOG, out: false, hasFile: false })
    onMessage?.({ chatId: "-1001234", id: 2, text: "[29-Oct-26 10:07 AM] Line 2: Termo", out: false, hasFile: false })
    onMessage?.({ chatId: "-1001234", id: 3, text: "[29-Oct-26 10:07 AM] Line 2: Patrícia costa ferreira", out: false, hasFile: false })
    await settle()

    expect(sent).toHaveLength(2)
    expect(sent[0].caption).toBe("confidencialidade - Djalma Isao Makino - Gabriel Carneiro de Oliveira")
    expect(sent[1].caption).toBe("confidencialidade - Djalma Isao Makino - Patrícia Costa Ferreira")
    expect(deleted).toEqual([100]) // o primeiro PDF
    // O errado sai ANTES de o corrigido ser enviado.
    expect(order).toEqual(["enviar", "apagar", "enviar"])
    expect(notices).toEqual([])
    expect(toasts.map((t) => t.title)).toEqual(["Documento automático enviado", "Documento automático corrigido"])

    const { readHistory } = await import("@/lib/history")
    expect((await readHistory()).map((h) => h.destination)).toEqual([
      "Automático - Equipe (agente corrigido)",
      "Automático - Equipe",
    ])
  })

  it("Alice em qualquer lugar da mensagem dos dados: gera uma vez só, já com Alice Aquino Zanin", async () => {
    const { startAutomation } = await import("@/lib/automation")
    await startAutomation()
    onMessage?.({ chatId: "-1001234", id: 1, text: `${LOG}\nTermo (Alice)`, out: false, hasFile: false })
    await settle()
    expect(sent).toHaveLength(1)
    expect(sent[0].caption).toBe("confidencialidade - Djalma Isao Makino - Alice Aquino Zanin")
    expect(deleted).toEqual([])
  })

  it("Alice numa mensagem depois do documento (até 1 minuto) refaz o documento e apaga o anterior", async () => {
    const { startAutomation } = await import("@/lib/automation")
    await startAutomation()
    onMessage?.({ chatId: "-1001234", id: 1, text: `${LOG}\nTermo`, out: false, hasFile: false })
    onMessage?.({ chatId: "-1001234", id: 2, text: "pode fazer com a alice por favor", out: false, hasFile: false })
    await settle()

    expect(sent).toHaveLength(2)
    expect(sent[0].caption).toBe("confidencialidade - Djalma Isao Makino - Gabriel Carneiro de Oliveira")
    expect(sent[1].caption).toBe("confidencialidade - Djalma Isao Makino - Alice Aquino Zanin")
    expect(deleted).toEqual([100])
    expect(order).toEqual(["enviar", "apagar", "enviar"])
  })

  it("agente na mesma mensagem: gera uma vez só, já com o agente", async () => {
    const { startAutomation } = await import("@/lib/automation")
    await startAutomation()
    onMessage?.({ chatId: "-1001234", id: 1, text: `${LOG}\nTermo\nPatrícia costa ferreira`, out: false, hasFile: false })
    await settle()
    expect(sent).toHaveLength(1)
    expect(sent[0].caption).toBe("confidencialidade - Djalma Isao Makino - Patrícia Costa Ferreira")
    expect(deleted).toEqual([])
  })

  it("nome de outra pessoa depois do documento é ignorado", async () => {
    const { startAutomation } = await import("@/lib/automation")
    await startAutomation()
    onMessage?.({ chatId: "-1001234", id: 1, text: `${LOG}\nTermo`, out: false, hasFile: false })
    onMessage?.({ chatId: "-1001234", id: 2, text: "Maria da Silva", out: false, hasFile: false })
    await settle()
    expect(sent).toHaveLength(1)
    expect(deleted).toEqual([])
  })

  it("agente depois de mais de 1 minuto não mexe no documento antigo", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      const { startAutomation } = await import("@/lib/automation")
      await startAutomation()
      onMessage?.({ chatId: "-1001234", id: 1, text: `${LOG}\nTermo`, out: false, hasFile: false })
      await vi.waitFor(() => expect(sent).toHaveLength(1))
      vi.setSystemTime(Date.now() + 90_000)
      onMessage?.({ chatId: "-1001234", id: 2, text: "Patrícia costa ferreira", out: false, hasFile: false })
      await settle()
      expect(sent).toHaveLength(1)
      expect(deleted).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it("se não conseguir apagar o anterior, avisa nas Mensagens salvas e envia o corrigido assim mesmo", async () => {
    failDelete = true
    const { startAutomation } = await import("@/lib/automation")
    await startAutomation()
    onMessage?.({ chatId: "-1001234", id: 1, text: `${LOG}\nTermo`, out: false, hasFile: false })
    onMessage?.({ chatId: "-1001234", id: 2, text: "Patrícia costa ferreira", out: false, hasFile: false })
    await settle()
    expect(sent).toHaveLength(2)
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatch(/não consegui apagar/i)
  })

  describe("nome completo pela apicpf (pedido só com NAME e CPF)", () => {
    const ONLY = "NAME: Sandra Amarilles\nCPF : 13643507852\nTermo"
    const turnOn = (lookupName = true) =>
      writeFile(
        path.join(dir, "auto.json"),
        JSON.stringify({
          enabled: true,
          chat: { id: "-1001234", title: "Equipe", kind: "group" },
          agent: "Gabriel Carneiro de Oliveira",
          template: "confidencialidade.docx",
          lookupName,
        }),
      )
    const run = async (text: string) => {
      const { startAutomation } = await import("@/lib/automation")
      await startAutomation()
      onMessage?.({ chatId: "-1001234", id: 1, text, out: false, hasFile: false })
      await settle()
    }

    it("a apicpf devolve o nome completo: o documento usa esse nome", async () => {
      await turnOn()
      lookupImpl = async () => "Sandra Amarilles Pereira"
      await run(ONLY)
      expect(lookups).toEqual([{ cpf: "13643507852", provider: "apicpf" }])
      expect(sent).toHaveLength(1)
      expect(sent[0].caption).toBe("confidencialidade - Sandra Amarilles Pereira - Gabriel Carneiro de Oliveira")
      expect(notices).toEqual([])
      expect(toasts).toEqual([
        { title: "Documento automático enviado", body: "Sandra Amarilles Pereira · Gabriel Carneiro de Oliveira" },
      ])
    })

    it("a apicpf não acha: usa o NAME e avisa o motivo no Windows e nas Mensagens salvas", async () => {
      await turnOn()
      lookupImpl = async () => {
        const { LookupError } = await import("@/lib/cpfhub")
        throw new LookupError("A apicpf.com não achou esse CPF.", 404, true)
      }
      await run(ONLY)
      expect(sent).toHaveLength(1)
      expect(sent[0].caption).toBe("confidencialidade - Sandra Amarilles - Gabriel Carneiro de Oliveira")
      expect(toasts).toHaveLength(2)
      expect(toasts[1]).toEqual({
        title: "Nome não encontrado na APICPF",
        body: "Sandra Amarilles: A apicpf.com não achou esse CPF. Busque o nome manualmente.",
      })
      expect(notices).toHaveLength(1)
      expect(notices[0]).toMatch(/Sandra Amarilles.*136\.435\.078-52.*não achou esse CPF.*Busque o nome manualmente/)
    })

    it("a apicpf devolve só uma palavra: usa o NAME e avisa", async () => {
      await turnOn()
      lookupImpl = async () => "Sandra"
      await run(ONLY)
      expect(sent[0].caption).toContain("Sandra Amarilles -")
      expect(notices[0]).toMatch(/só uma palavra/)
    })

    it("pedido com nome puxado ou com nome mais completo no NOTE não consulta a apicpf", async () => {
      await turnOn()
      lookupImpl = async () => "Nome Da Api"
      await run("NAME: Sandra Amarilles\nCPF : 13643507852\nnome puxado: Sandra Amarilles Pereira\nTermo")
      expect(sent[0].caption).toContain("Sandra Amarilles Pereira")
      expect(lookups).toEqual([])
    })

    it("com a opção desligada, nunca consulta", async () => {
      await turnOn(false)
      lookupImpl = async () => "Nome Da Api"
      await run(ONLY)
      expect(lookups).toEqual([])
      expect(sent[0].caption).toContain("Sandra Amarilles -")
      expect(notices).toEqual([])
    })
  })

  it("desligado: não escuta", async () => {
    await writeFile(path.join(dir, "auto.json"), JSON.stringify({ enabled: false, chat: null, agent: "A", template: "a.docx" }))
    const { startAutomation, automationStatus } = await import("@/lib/automation")
    await startAutomation()
    expect(automationStatus().status).toBe("off")
    expect(onMessage).toBeNull()
  })
})
