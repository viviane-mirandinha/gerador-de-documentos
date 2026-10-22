// Liga/desliga o início automático do programa ao entrar no Windows (sem janela, sem abrir o navegador).
// Cria um pequeno arquivo na pasta "Inicializar" do usuário; não mexe no registro nem em serviços.
// Uso: pnpm inicio:instalar | pnpm inicio:remover | pnpm inicio:status
import { existsSync } from "node:fs"
import { mkdir, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const command = process.argv[2] ?? "status"

if (process.platform !== "win32") {
  console.error("O início automático só está pronto para o Windows.")
  process.exit(1)
}
if (!process.env.APPDATA) {
  console.error("Não encontrei a variável APPDATA do Windows.")
  process.exit(1)
}

const startupDir = path.join(process.env.APPDATA, "Microsoft", "Windows", "Start Menu", "Programs", "Startup")
const file = path.join(startupDir, "Gerador de PDF.vbs")
const log = path.join(root, "config", "servidor.log")

/** Texto do .vbs: roda o servidor escondido, reaproveitando o último build, e guarda a saída em config/servidor.log. */
function script() {
  const node = process.execPath
  const start = path.join(root, "scripts", "start-local.mjs")
  const cmd = `cmd /c ""${node}" "${start}" > "${log}" 2>&1"`
  const vbsString = (text) => `"${text.replaceAll('"', '""')}"`
  return [
    "' Gerador de PDF: sobe o servidor local ao entrar no Windows (criado por pnpm inicio:instalar).",
    'Set shell = CreateObject("WScript.Shell")',
    `shell.CurrentDirectory = ${vbsString(root)}`,
    'Set env = shell.Environment("Process")',
    'env("GERADOR_SEM_BUILD") = "1"',
    'env("GERADOR_NAO_ABRIR") = "1"',
    `shell.Run ${vbsString(cmd)}, 0, False`,
    "",
  ].join("\r\n")
}

if (command === "instalar") {
  await mkdir(startupDir, { recursive: true })
  // BOM + UTF-16: o Windows lê certo mesmo com acentos no caminho.
  await writeFile(file, `﻿${script()}`, "utf16le")
  console.log(`Início automático ligado.\nArquivo: ${file}\n`)
  console.log("A partir do próximo login o programa sobe sozinho, escondido. Abra http://127.0.0.1:3000 no navegador.")
  if (!existsSync(path.join(root, ".next", "BUILD_ID"))) {
    console.log("\nAtenção: ainda não existe um build. Rode `pnpm start:local` uma vez antes (ele faz o build).")
  }
  console.log(`Se algo falhar, veja o registro em: ${log}`)
} else if (command === "remover") {
  await rm(file, { force: true })
  console.log("Início automático desligado.")
} else if (command === "status") {
  console.log(existsSync(file) ? `Ligado (${file}).` : "Desligado. Use `pnpm inicio:instalar` para ligar.")
} else {
  console.error("Uso: pnpm inicio:instalar | pnpm inicio:remover | pnpm inicio:status")
  process.exit(1)
}
