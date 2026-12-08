import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { AppError } from "@/lib/errors"
import { encryptArgs, protectPdf, type PdfSecurityDeps } from "@/lib/pdf-security"
import {
  generateOwnerPassword,
  MAX_PASSWORD_LENGTH,
  parsePdfSecurity,
  type PdfSecurityConfig,
} from "@/lib/pdf-security-policy"
import { pdfSecurityFile, readPdfSecurity, writePdfSecurity } from "@/lib/pdf-security-store"

const OWNER = "dono-segredo-123"

function config(change: Partial<PdfSecurityConfig> = {}): PdfSecurityConfig {
  return {
    enabled: true,
    ownerPassword: OWNER,
    userPassword: "",
    allowPrinting: true,
    flatten: true,
    ...change,
  }
}

/** qpdf simulado: grava os arquivos que o de verdade gravaria e anota os argumentos usados. */
function fakeDeps(
  current: PdfSecurityConfig,
  options: { exec?: PdfSecurityDeps["exec"]; qpdf?: boolean } = {},
) {
  const calls: string[][] = []
  const deps: PdfSecurityDeps = {
    readConfig: async () => current,
    resolveQpdf: async () => (options.qpdf === false ? null : { command: "qpdf", description: "qpdf" }),
    tempRoot: () => os.tmpdir(),
    exec: async (_command, args) => {
      calls.push(args)
      const output = args[args.length - 1]
      const marker = args[0] === "--flatten-annotations=all" ? "achatado" : "protegido"
      await writeFile(output, `%PDF-${marker}`)
      return { timedOut: false, error: null }
    },
  }
  if (options.exec) deps.exec = options.exec
  return { deps, calls }
}

describe("regras da proteção do PDF", () => {
  it("completa o que faltar com os padrões de fábrica", () => {
    expect(parsePdfSecurity({ ownerPassword: OWNER })).toEqual(config())
  })

  it("aceita a proteção desligada mesmo sem senha", () => {
    expect(parsePdfSecurity({ enabled: false, ownerPassword: "" })).toEqual(config({ enabled: false, ownerPassword: "" }))
  })

  it.each([
    [null, /inválida/],
    [{ ownerPassword: "" }, /pelo menos 6/],
    [{ ownerPassword: "12345" }, /pelo menos 6/],
    [{ ownerPassword: "x".repeat(MAX_PASSWORD_LENGTH + 1) }, /passa de 128/],
    [{ ownerPassword: OWNER, userPassword: "abc" }, /pelo menos 6/],
    [{ ownerPassword: OWNER, userPassword: OWNER }, /não pode ser igual/],
  ])("recusa %j", (input, message) => {
    expect(() => parsePdfSecurity(input)).toThrow(message)
  })

  it("sorteia senhas de dono de 24 letras e números, sempre diferentes", () => {
    const first = generateOwnerPassword()
    const second = generateOwnerPassword()
    expect(first).toMatch(/^[a-zA-Z0-9]{24}$/)
    expect(second).toMatch(/^[a-zA-Z0-9]{24}$/)
    expect(first).not.toBe(second)
  })
})

describe("argumentos do qpdf", () => {
  it("deixa imprimir e bloqueia o resto", () => {
    expect(encryptArgs(config(), "entrada.pdf", "saida.pdf")).toEqual([
      "--encrypt",
      "",
      OWNER,
      "256",
      "--print=full",
      "--modify=none",
      "--extract=n",
      "--",
      "entrada.pdf",
      "saida.pdf",
    ])
  })

  it("bloqueia a impressão quando pedido, e usa a senha de abertura", () => {
    const args = encryptArgs(config({ allowPrinting: false, userPassword: "abrir123" }), "a.pdf", "b.pdf")
    expect(args).toContain("abrir123")
    expect(args).toContain("--print=none")
  })
})

describe("proteção do PDF", () => {
  const pdf = Buffer.from("%PDF-original")

  it("devolve o PDF como veio quando a proteção está desligada", async () => {
    const { deps } = fakeDeps(config({ enabled: false }))
    await expect(protectPdf(pdf, deps)).resolves.toBe(pdf)
  })

  it("falha com instruções (e não entrega sem proteção) quando falta o qpdf", async () => {
    const { deps } = fakeDeps(config(), { qpdf: false })
    await expect(protectPdf(pdf, deps)).rejects.toMatchObject({ code: "no_qpdf" })
  })

  it("achata as anotações e depois criptografa", async () => {
    const { deps, calls } = fakeDeps(config())
    const result = await protectPdf(pdf, deps)

    expect(result.toString("latin1")).toBe("%PDF-protegido")
    expect(calls).toHaveLength(2)
    expect(calls[0]).toEqual([
      "--flatten-annotations=all",
      expect.stringMatching(/entrada\.pdf$/),
      expect.stringMatching(/achatado\.pdf$/),
    ])
    expect(calls[1]).toEqual(encryptArgs(config(), calls[1][8], calls[1][9]))
    // A senha entra só na criptografia, nunca no achatamento.
    expect(calls[1][2]).toBe(OWNER)
    expect(calls[0]).not.toContain(OWNER)
  })

  it("não achata quando desligado", async () => {
    const { deps, calls } = fakeDeps(config({ flatten: false }))
    await protectPdf(pdf, deps)
    expect(calls).toHaveLength(1)
    expect(calls[0][0]).toBe("--encrypt")
  })

  it("ainda protege quando o qpdf não sabe achatar", async () => {
    const { deps } = fakeDeps(config(), {
      exec: async (_command, args) => {
        const output = args[args.length - 1]
        if (args[0] === "--flatten-annotations=all") return { timedOut: false, error: new Error("argumento desconhecido") }
        await writeFile(output, "%PDF-protegido")
        return { timedOut: false, error: null }
      },
    })
    const result = await protectPdf(pdf, deps)
    expect(result.toString("latin1")).toBe("%PDF-protegido")
  })

  it("falha sem vazar a senha quando o qpdf dá erro", async () => {
    const { deps } = fakeDeps(config(), {
      exec: async (_command, args) => ({
        timedOut: false,
        error: new Error(`Command failed: qpdf --encrypt "" ${OWNER} 256 -- ${args[8]} ${args[9]}`),
      }),
    })
    const failure = await protectPdf(pdf, deps).then(
      () => null,
      (error: unknown) => error as AppError,
    )
    expect(failure).toBeInstanceOf(AppError)
    expect(failure?.code).toBe("pdf_security_failed")
    expect(failure?.message).not.toContain(OWNER)
  })

  it("avisa quando o qpdf passa do tempo", async () => {
    const { deps } = fakeDeps(config(), {
      exec: async () => ({ timedOut: true, error: null }),
    })
    await expect(protectPdf(pdf, deps)).rejects.toMatchObject({ code: "pdf_security_failed", status: 504 })
  })
})

describe("arquivo da proteção do PDF", () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "seguranca-pdf-"))
    process.env.PDF_SECURITY_FILE = path.join(dir, "sub", "seguranca-pdf.json")
  })
  afterEach(async () => {
    delete process.env.PDF_SECURITY_FILE
    await rm(dir, { recursive: true, force: true })
  })

  it("sorteia e grava a senha de dono na primeira leitura", async () => {
    const first = await readPdfSecurity()
    expect(first.enabled).toBe(true)
    expect(first.ownerPassword).toMatch(/^[a-zA-Z0-9]{24}$/)
    expect(first.userPassword).toBe("")

    // Na segunda vez vem do arquivo: a senha não muda a cada leitura.
    expect(await readPdfSecurity()).toEqual(first)
    const saved = JSON.parse(await readFile(process.env.PDF_SECURITY_FILE!, "utf8")) as PdfSecurityConfig
    expect(saved).toEqual(first)
  })

  it("grava e relê o que a tela mandou", async () => {
    const wanted = config({ allowPrinting: false, flatten: false, userPassword: "abrir123" })
    await writePdfSecurity(wanted)
    expect(await readPdfSecurity()).toEqual(wanted)
  })

  it("não grava configuração inválida", async () => {
    await writePdfSecurity(config())
    await expect(writePdfSecurity({ enabled: true, ownerPassword: "" })).rejects.toThrow(/pelo menos 6/)
    expect(await readPdfSecurity()).toEqual(config())
  })

  it("avisa quando o arquivo está corrompido", async () => {
    await mkdir(path.dirname(process.env.PDF_SECURITY_FILE!), { recursive: true })
    await writeFile(process.env.PDF_SECURITY_FILE!, "{ isto não é json")
    await expect(readPdfSecurity()).rejects.toMatchObject({ code: "invalid_pdf_security" })
  })

  it("usa PDF_SECURITY_FILE como caminho", () => {
    expect(pdfSecurityFile()).toBe(process.env.PDF_SECURITY_FILE)
  })
})
