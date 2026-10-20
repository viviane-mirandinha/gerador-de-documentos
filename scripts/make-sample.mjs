// Gera test/fixtures/modelo-exemplo.docx (modelo de demonstração, sem dados reais).
import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import PizZip from "pizzip"

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
const esc = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
const run = (text, { bold = false, size } = {}) =>
  `<w:r><w:rPr>${bold ? "<w:b/>" : ""}${size ? `<w:sz w:val="${size}"/>` : ""}</w:rPr><w:t xml:space="preserve">${esc(text)}</w:t></w:r>`
const p = (...runs) => `<w:p>${runs.join("")}</w:p>`

const body = [
  p(run("CONTRATO DE PRESTAÇÃO DE SERVIÇOS", { bold: true, size: 32 })),
  p(run("Contratante: "), run("{{", { bold: true }), run("nome_", { bold: true }), run("completo}}", { bold: true }),
    run(", CPF {{cpf_contratante}}, residente em {{endereco_contratante}}.")),
  p(run("Empresa contratada: {{empresa}}, CNPJ {{cnpj_empresa}}.")),
  p(run("O valor total do contrato é de {{valor_total}}, a ser pago em {{data_pagamento}}.")),
  p(run("Observações: {{observacao}}")),
  p(run("Assinado por {{nome_completo}} em {{data_assinatura}}.")),
].join("")

const zip = new PizZip()
zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`)
zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`)
zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${W}><w:body>${body}</w:body></w:document>`)

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../test/fixtures/modelo-exemplo.docx")
mkdirSync(path.dirname(out), { recursive: true })
writeFileSync(out, zip.generate({ type: "nodebuffer", compression: "DEFLATE" }))
console.log("Gerado:", out)
