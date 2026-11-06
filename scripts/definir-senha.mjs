// Define (ou troca) a senha do app. Grava só sal + hash em config/.idx-7c41e9.dat; a senha nunca é salva.
// Uso: pnpm senha            (pergunta a senha)
//      pnpm senha "minhaSenha"
import { randomBytes, scrypt } from "node:crypto"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import readline from "node:readline/promises"
import { fileURLToPath } from "node:url"

// Mesmos parâmetros de src/lib/auth.ts.
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const file = process.env.AUTH_FILE?.trim() || path.join(root, "config", ".idx-7c41e9.dat")

let password = process.argv[2]
if (!password) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  password = await rl.question("Nova senha: ")
  rl.close()
}
if (!password) {
  console.error("Senha vazia: nada foi alterado.")
  process.exit(1)
}

const salt = randomBytes(16)
const hash = await new Promise((resolve, reject) =>
  scrypt(password.normalize("NFKC"), salt, 32, SCRYPT, (error, key) => (error ? reject(error) : resolve(key))),
)
await mkdir(path.dirname(file), { recursive: true })
await writeFile(file, `${JSON.stringify({ salt: salt.toString("hex"), hash: hash.toString("hex") }, null, 2)}\n`, "utf8")
console.log(`Senha gravada (apenas o hash) em ${file}`)
