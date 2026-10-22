import { readdir } from "node:fs/promises"
import os from "node:os"
import { describe, expect, it } from "vitest"

import { convertDocxToPdf, findConverters } from "@/lib/converter"
import { resolveSoffice } from "@/lib/soffice"
import { renderDocx } from "@/lib/template"

import { makeDocx } from "./helpers/make-docx"

const launcher = await resolveSoffice()
const converters = await findConverters()

describe.skipIf(converters.length === 0)("conversão real (Word ou LibreOffice)", () => {
  it("converte um modelo preenchido em PDF e limpa os temporários", async () => {
    const template = makeDocx(["Contrato de {{nome_completo}}", "Valor: {{valor_total}}"])
    const { docx } = renderDocx(template, { nome_completo: "Maria Silva", valor_total: "1500" })

    const pdf = await convertDocxToPdf(docx)
    expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-")
    expect(pdf.length).toBeGreaterThan(1000)

    const left = (await readdir(launcher?.tmpBase ?? os.tmpdir())).filter((n) => /^gerador-pdf-[A-Za-z0-9]{6}$/.test(n)) // pastas de conversão (não a do clipboard nem a do worker)
    expect(left).toEqual([])
  }, 120_000)

  it("serializa conversões simultâneas (fila) e todas terminam", async () => {
    const docx = makeDocx(["Documento simples"])
    const results = await Promise.all([convertDocxToPdf(docx), convertDocxToPdf(docx)])
    for (const pdf of results) expect(pdf.subarray(0, 4).toString("latin1")).toBe("%PDF")
  }, 180_000)
})
