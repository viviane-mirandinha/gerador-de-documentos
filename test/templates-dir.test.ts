import { mkdtemp, rm, symlink, writeFile, mkdir } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { listTemplates, readTemplate } from "@/lib/templates-dir"

import { makeDocx } from "./helpers/make-docx"

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "modelos-test-"))
  process.env.TEMPLATES_DIR = dir
})
afterEach(async () => {
  delete process.env.TEMPLATES_DIR
  await rm(dir, { recursive: true, force: true })
})

describe("pasta de modelos", () => {
  it("lista só .docx visíveis, em ordem", async () => {
    const docx = makeDocx(["{{a}}"])
    await writeFile(path.join(dir, "b contrato.docx"), docx)
    await writeFile(path.join(dir, "A recibo.DOCX"), docx)
    await writeFile(path.join(dir, "~$recibo.docx"), docx)
    await writeFile(path.join(dir, ".oculto.docx"), docx)
    await writeFile(path.join(dir, "notas.txt"), "x")
    await mkdir(path.join(dir, "sub.docx"))
    const { templates } = await listTemplates()
    expect(templates.map((t) => t.name)).toEqual(["A recibo.DOCX", "b contrato.docx"])
  })

  it("cria a pasta se não existir", async () => {
    const nested = path.join(dir, "novo")
    process.env.TEMPLATES_DIR = nested
    expect((await listTemplates()).templates).toEqual([])
  })

  it("lê um modelo pelo nome", async () => {
    await writeFile(path.join(dir, "ok.docx"), makeDocx(["{{a}}"]))
    expect((await readTemplate("ok.docx")).length).toBeGreaterThan(100)
  })

  it.each(["../fora.docx", "/etc/passwd", "sub/x.docx", "..\\x.docx", "x.txt", "~$x.docx", ""])(
    "recusa o nome %j",
    async (name) => {
      await expect(readTemplate(name)).rejects.toThrow()
    },
  )

  it("avisa quando o arquivo sumiu", async () => {
    await expect(readTemplate("nao-existe.docx")).rejects.toThrow(/não está mais na pasta/)
  })

  it("não segue link para fora (arquivo que não é docx continua barrado)", async () => {
    await writeFile(path.join(dir, "segredo.txt"), "isto não é docx")
    await symlink(path.join(dir, "segredo.txt"), path.join(dir, "link.docx"))
    await expect(readTemplate("link.docx")).rejects.toThrow()
  })
})
