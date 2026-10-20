import PizZip from "pizzip"

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

/** Um parágrafo; cada item do array vira um run separado (simula o Word quebrando a tag). */
export function paragraph(runs: string | string[]): string {
  const list = typeof runs === "string" ? [runs] : runs
  const body = list
    .map((t) => `<w:r><w:t xml:space="preserve">${escapeXml(t)}</w:t></w:r>`)
    .join("")
  return `<w:p>${body}</w:p>`
}

export function makeDocx(
  paragraphs: Array<string | string[]>,
  options: { header?: string[] } = {},
): Buffer {
  const header = options.header
  const zip = new PizZip()
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>${header ? '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>' : ""}</Types>`,
  )
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
  )
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${NS}><w:body>${paragraphs.map(paragraph).join("")}</w:body></w:document>`,
  )
  if (header) {
    zip.file(
      "word/header1.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr ${NS}>${header.map(paragraph).join("")}</w:hdr>`,
    )
    zip.file(
      "word/_rels/document.xml.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/></Relationships>`,
    )
  }
  return zip.generate({ type: "nodebuffer", compression: "DEFLATE" })
}

/** Texto de todos os parágrafos de um .docx, para conferir a substituição. */
export function docxText(docx: Buffer, path = "word/document.xml"): string {
  const xml = new PizZip(docx).file(path)?.asText() ?? ""
  return xml
    .replace(/<\/w:p>/g, "\n")
    .replace(/<w:br\/>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
}

export function docxXml(docx: Buffer, path = "word/document.xml"): string {
  return new PizZip(docx).file(path)?.asText() ?? ""
}
