import { existsSync } from "node:fs"
import { readFile, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"

import { AppError } from "@/lib/errors"
import {
  DEFAULT_RASTER_DPI,
  MAX_RASTER_DPI,
  MIN_RASTER_DPI,
  parseRasterDpi,
  rasterArgs,
  rasterizePdf,
  type RasterDeps,
} from "@/lib/pdf-raster"

const PDF = Buffer.from("%PDF-original")

/** Ghostscript simulado: grava o arquivo que o de verdade gravaria e anota os argumentos usados. */
function fakeDeps(options: { exec?: RasterDeps["exec"]; gs?: boolean } = {}) {
  const calls: string[][] = []
  const deps: RasterDeps = {
    resolveGhostscript: async () => (options.gs === false ? null : { command: "gswin64c", description: "gswin64c" }),
    tempRoot: () => os.tmpdir(),
    exec: async (_command, args) => {
      calls.push(args)
      const output = args.find((arg) => arg.startsWith("-sOutputFile="))?.slice("-sOutputFile=".length)
      if (output) await writeFile(output, "%PDF-imagem")
      return { timedOut: false, error: null }
    },
  }
  if (options.exec) deps.exec = options.exec
  return { deps, calls }
}

/** Lê o caminho de saída que foi para a linha de comando. */
function outputOf(args: string[]): string {
  const output = args.find((arg) => arg.startsWith("-sOutputFile="))?.slice("-sOutputFile=".length)
  if (!output) throw new Error("o teste não achou -sOutputFile na linha de comando")
  return output
}

describe("argumentos do Ghostscript", () => {
  it("usa o device de imagem, o dpi pedido e entrega as páginas em imagem", () => {
    const args = rasterArgs(DEFAULT_RASTER_DPI, "entrada.pdf", "saida.pdf")
    expect(args).toContain("-sDEVICE=pdfimage24")
    expect(args).toContain(`-r${DEFAULT_RASTER_DPI}`)
    expect(args).toContain("-sOutputFile=saida.pdf")
    // O PDF de entrada é sempre o último argumento; sem -dSAFER o Ghostscript fica solto na máquina.
    expect(args[args.length - 1]).toBe("entrada.pdf")
    expect(args[0]).toBe("-dSAFER")
    expect(args).toContain("-dTextAlphaBits=4")
  })

  it("não passa dpi quebrado para o programa", () => {
    expect(rasterArgs(150.4, "a.pdf", "b.pdf")).toContain("-r150")
  })
})

describe("dpi da rasterização", () => {
  it("usa o padrão quando ninguém escolheu", () => {
    expect(parseRasterDpi(undefined)).toBe(DEFAULT_RASTER_DPI)
    expect(parseRasterDpi(null)).toBe(DEFAULT_RASTER_DPI)
    expect(parseRasterDpi("")).toBe(DEFAULT_RASTER_DPI)
  })

  it("aceita o que veio do formulário como texto", () => {
    expect(parseRasterDpi("150")).toBe(150)
    expect(parseRasterDpi(String(MIN_RASTER_DPI))).toBe(MIN_RASTER_DPI)
    expect(parseRasterDpi(String(MAX_RASTER_DPI))).toBe(MAX_RASTER_DPI)
  })

  it.each(["10", String(MAX_RASTER_DPI + 1), "abc", "-72", "Infinity", "NaN"])("recusa %s", (raw) => {
    expect(() => parseRasterDpi(raw)).toThrow(/entre 72 e 1200/)
  })
})

describe("rasterização do PDF", () => {
  it("devolve o PDF em imagem que o Ghostscript gravou", async () => {
    const { deps, calls } = fakeDeps()
    const result = await rasterizePdf(PDF, 150, deps)

    expect(result.toString("latin1")).toBe("%PDF-imagem")
    expect(calls).toHaveLength(1)
    expect(calls[0]).toContain("-r150")
    expect(calls[0][0]).toBe("-dSAFER")
  })

  it("entrega o PDF original ao programa e apaga a pasta depois", async () => {
    const seen: { input: Buffer | null; dir: string | null } = { input: null, dir: null }
    const { deps } = fakeDeps({
      exec: async (_command, args) => {
        const input = args[args.length - 1]
        seen.dir = path.dirname(input)
        seen.input = await readFile(input)
        await writeFile(outputOf(args), "%PDF-imagem")
        return { timedOut: false, error: null }
      },
    })

    await rasterizePdf(PDF, DEFAULT_RASTER_DPI, deps)

    expect(seen.input?.equals(PDF)).toBe(true)
    // A pasta temporária tem dados do cliente: não pode ficar para trás.
    expect(seen.dir).not.toBeNull()
    expect(existsSync(seen.dir ?? "")).toBe(false)
  })

  it("falha com instruções (e não entrega com texto) quando falta o Ghostscript", async () => {
    const { deps } = fakeDeps({ gs: false })
    await expect(rasterizePdf(PDF, DEFAULT_RASTER_DPI, deps)).rejects.toMatchObject({
      code: "no_ghostscript",
      status: 503,
    })
  })

  it("avisa quando o Ghostscript passa do tempo", async () => {
    const { deps } = fakeDeps({ exec: async () => ({ timedOut: true, error: null }) })
    const failure = await rasterizePdf(PDF, DEFAULT_RASTER_DPI, deps).then(
      () => null,
      (error: unknown) => error as AppError,
    )
    expect(failure?.code).toBe("raster_failed")
    expect(failure?.status).toBe(504)
  })

  it("avisa quando o Ghostscript dá erro", async () => {
    const { deps } = fakeDeps({ exec: async () => ({ timedOut: false, error: new Error("falhou") }) })
    await expect(rasterizePdf(PDF, DEFAULT_RASTER_DPI, deps)).rejects.toMatchObject({
      code: "raster_failed",
      status: 500,
    })
  })

  it("não aceita sucesso sem arquivo: o Ghostscript pode terminar sem gravar nada", async () => {
    const { deps } = fakeDeps({ exec: async () => ({ timedOut: false, error: null }) })
    await expect(rasterizePdf(PDF, DEFAULT_RASTER_DPI, deps)).rejects.toThrow(/sem criar o PDF em imagem/)
  })

  it("não aceita um arquivo que não é PDF", async () => {
    const { deps } = fakeDeps({
      exec: async (_command, args) => {
        await writeFile(outputOf(args), "isto não é um PDF")
        return { timedOut: false, error: null }
      },
    })
    await expect(rasterizePdf(PDF, DEFAULT_RASTER_DPI, deps)).rejects.toThrow(/não é um PDF/)
  })
})
