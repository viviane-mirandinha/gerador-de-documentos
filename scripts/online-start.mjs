// Início do app em servidor (Docker). Faz duas coisas:
//   1. Se existir a variável SENHA_INICIAL, grava (só o hash) a senha de acesso em config/.idx-7c41e9.dat
//      a cada início; para trocar a senha, mude a variável e reinicie.
//   2. Sobe o Next.js escutando em todas as interfaces, na porta PORT (o Railway define).
import { spawn } from "node:child_process"
import { randomBytes, scrypt } from "node:crypto"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"

// Mesmos parâmetros de src/lib/auth.ts e scripts/definir-senha.mjs.
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const file = process.env.AUTH_FILE?.trim() || path.join(root, "config", ".idx-7c41e9.dat")

const senha = process.env.SENHA_INICIAL
if (senha) {
  const salt = randomBytes(16)
  const hash = await new Promise((resolve, reject) =>
    scrypt(senha.normalize("NFKC"), salt, 32, SCRYPT, (error, key) => (error ? reject(error) : resolve(key))),
  )
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, `${JSON.stringify({ salt: salt.toString("hex"), hash: hash.toString("hex") }, null, 2)}\n`, "utf8")
  console.log("Senha de acesso gravada (apenas o hash).")
} else {
  console.warn("SENHA_INICIAL não definida: sem senha gravada, o app fica trancado.")
}

const port = process.env.PORT || "3000"
const next = path.join(root, "node_modules", "next", "dist", "bin", "next")
const child = spawn(process.execPath, [next, "start", "-H", "0.0.0.0", "-p", port], { stdio: "inherit", cwd: root })
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal))
child.on("exit", (code) => process.exit(code ?? 0))
