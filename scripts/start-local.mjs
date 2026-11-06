// Faz o build, sobe o servidor só em 127.0.0.1 e abre o navegador.
import { execFile, spawn } from "node:child_process"
import { existsSync } from "node:fs"
import net from "node:net"
import { fileURLToPath } from "node:url"
import path from "node:path"

const HOST = "127.0.0.1"
const PORT = Number(process.env.PORT ?? 3000)
const URL = `http://${HOST}:${PORT}`
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const env = { ...process.env, NEXT_TELEMETRY_DISABLED: "1" }
const nextBin = path.join(root, "node_modules", "next", "dist", "bin", "next")

function run(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [nextBin, ...args], { cwd: root, env, stdio: "inherit" })
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`next ${args[0]} saiu com código ${code}`))))
  })
}

function waitForPort(timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const socket = net.connect({ host: HOST, port: PORT })
      socket.once("connect", () => {
        socket.destroy()
        resolve()
      })
      socket.once("error", () => {
        socket.destroy()
        if (Date.now() > deadline) reject(new Error("O servidor não respondeu a tempo."))
        else setTimeout(attempt, 300)
      })
    }
    attempt()
  })
}

function openBrowser(url) {
  const opener =
    process.platform === "win32"
      ? ["cmd", ["/c", "start", "", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]]
  execFile(opener[0], opener[1], (error) => {
    if (error) console.log(`Abra no navegador: ${url}`)
  })
}

// No início automático do Windows (GERADOR_SEM_BUILD=1) reaproveita o último build, para subir logo.
const reuseBuild = process.env.GERADOR_SEM_BUILD === "1" && existsSync(path.join(root, ".next", "BUILD_ID"))
if (!reuseBuild) await run(["build"])

const server = spawn(process.execPath, [nextBin, "start", "-H", HOST, "-p", String(PORT)], {
  cwd: root,
  env,
  stdio: "inherit",
})
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.kill(signal))
server.on("exit", (code) => process.exit(code ?? 0))

await waitForPort()
console.log(`\nPronto: ${URL} (Ctrl+C para parar)\n`)
if (process.env.GERADOR_NAO_ABRIR !== "1") openBrowser(URL)
