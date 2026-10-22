// Entra na sua conta do Telegram (API de usuário / MTProto, via GramJS). Os chats de destino
// (um botão para cada) são criados em Configurações, no app.
// Grava a sessão em config/.tg-3b8d51.dat. Essa sessão equivale à sua conta logada: não compartilhe.
// Uso: pnpm telegram
import { createRequire } from "node:module"
import { chmod, mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import readline from "node:readline"
import { fileURLToPath } from "node:url"

const require = createRequire(import.meta.url)
const { TelegramClient } = require("telegram")
const { StringSession } = require("telegram/sessions")

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const file = process.env.TELEGRAM_FILE?.trim() || path.join(root, "config", ".tg-3b8d51.dat")

const muted = { on: false }
const rl = readline.createInterface({
  input: process.stdin,
  output: new (require("node:stream").Writable)({
    write(chunk, _enc, cb) {
      if (!muted.on) process.stdout.write(chunk)
      cb()
    },
  }),
  terminal: true,
})

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      muted.on = false
      if (hidden) process.stdout.write("\n")
      resolve(answer.trim())
    })
    // A pergunta já foi escrita; só o que for digitado daqui em diante fica oculto.
    muted.on = hidden
  })
}

console.log("Pegue o api_id e o api_hash em https://my.telegram.org (API development tools).\n")
const apiId = Number(await ask("api_id: "))
const apiHash = await ask("api_hash: ", { hidden: true })
if (!Number.isInteger(apiId) || apiId <= 0 || !apiHash) {
  console.error(
    "api_id/api_hash inválidos. O api_id é só NÚMEROS (ex.: 1234567); o api_hash é o código longo de letras e números, pedido na pergunta seguinte.",
  )
  process.exit(1)
}

const client = new TelegramClient(new StringSession(""), apiId, apiHash, { connectionRetries: 3 })
await client.start({
  phoneNumber: () => ask("Telefone (com +55...): "),
  phoneCode: () => ask("Código que chegou no Telegram: "),
  password: () => ask("Senha de 2 etapas (se não tiver, Enter): ", { hidden: true }),
  onError: (error) => console.error("Erro:", error.errorMessage ?? error.message),
})

console.log("\nEntrou.")

const session = client.session.save()
await mkdir(path.dirname(file), { recursive: true })
await writeFile(file, `${JSON.stringify({ apiId, apiHash, session }, null, 2)}\n`, "utf8")
await chmod(file, 0o600).catch(() => undefined)
console.log(`\nPronto. Sessão gravada em ${file}\nAgora crie os botões de envio em Configurações, no app.`)
await client.destroy()
rl.close()
process.exit(0)
