/** Ao subir o servidor, religa a escuta do documento automático (se estiver ligada nas configurações). */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return
  const { startAutomation } = await import("./lib/automation")
  void startAutomation().catch(() => undefined)
}
