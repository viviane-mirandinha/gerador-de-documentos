import { afterEach, describe, expect, it, vi } from "vitest"

import {
  convertWith,
  findConverters,
  type ConverterDeps,
} from "@/lib/converter"
import { AppError } from "@/lib/errors"
import type { SofficeLauncher } from "@/lib/soffice"

const launcher: SofficeLauncher = { command: "soffice", prefix: [], tmpBase: "/tmp", description: "x" }
const pdf = (tag: string) => Buffer.from(`%PDF-${tag}`)

function deps(opts: { word?: boolean; lo?: boolean; wordFails?: AppError }): ConverterDeps {
  return {
    detectWord: async () => (opts.word ? "win32" : null),
    resolveSoffice: async () => (opts.lo ? launcher : null),
    convertWithWord: async () => {
      if (opts.wordFails) throw opts.wordFails
      return pdf("word")
    },
    convertWithLibreOffice: async () => pdf("lo"),
  }
}

afterEach(() => {
  delete process.env.CONVERTER
  vi.restoreAllMocks()
})

describe("ordem dos conversores", () => {
  it("prefere o Word quando os dois existem", async () => {
    const list = await findConverters(deps({ word: true, lo: true }))
    expect(list.map((c) => c.kind)).toEqual(["word", "libreoffice"])
    const { used, pdf: out } = await convertWith(Buffer.from("x"), list)
    expect(used).toBe("word")
    expect(out.toString()).toBe("%PDF-word")
  })

  it("usa o LibreOffice quando não há Word", async () => {
    const list = await findConverters(deps({ lo: true }))
    const { used } = await convertWith(Buffer.from("x"), list)
    expect(used).toBe("libreoffice")
  })

  it("sem nenhum dos dois, orienta a instalar um deles", async () => {
    const list = await findConverters(deps({}))
    await expect(convertWith(Buffer.from("x"), list)).rejects.toMatchObject({
      code: "no_converter",
      message: expect.stringMatching(/Word[\s\S]*LibreOffice/),
    })
  })

  it("se o Word falhar, cai para o LibreOffice", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const list = await findConverters(
      deps({ word: true, lo: true, wordFails: new AppError("convert_failed", "falhou", 500) }),
    )
    const { used } = await convertWith(Buffer.from("x"), list)
    expect(used).toBe("libreoffice")
  })

  it("se o Word falhar e não houver LibreOffice, mostra o erro do Word", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const list = await findConverters(
      deps({ word: true, wordFails: new AppError("convert_timeout", "demorou", 504) }),
    )
    await expect(convertWith(Buffer.from("x"), list)).rejects.toMatchObject({
      code: "convert_timeout",
    })
  })

  it("CONVERTER=libreoffice ignora o Word", async () => {
    process.env.CONVERTER = "libreoffice"
    const list = await findConverters(deps({ word: true, lo: true }))
    expect(list.map((c) => c.kind)).toEqual(["libreoffice"])
  })
})
