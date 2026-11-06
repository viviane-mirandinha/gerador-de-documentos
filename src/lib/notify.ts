import { execFile } from "node:child_process"

const TIMEOUT_MS = 15_000

/** Identificação do PowerShell: o Windows só mostra o aviso de um programa que ele conhece. */
const APP_ID = "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe"

/** Título e texto chegam por variáveis de ambiente (nunca montados dentro do script). */
const SCRIPT = `$ErrorActionPreference = 'Stop'
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
$title = [System.Security.SecurityElement]::Escape($env:GPDF_TITLE)
$body = [System.Security.SecurityElement]::Escape($env:GPDF_BODY)
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml("<toast><visual><binding template='ToastGeneric'><text>$title</text><text>$body</text></binding></visual></toast>")
$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($env:GPDF_APP_ID).Show($toast)
`

const ENCODED_SCRIPT = Buffer.from(SCRIPT, "utf16le").toString("base64")

/**
 * Mostra uma notificação do Windows. Só existe no Windows; em outros sistemas, ou se falhar, não faz nada:
 * o aviso é um extra e nunca pode atrapalhar o documento.
 */
export function notifyWindows(title: string, body: string): Promise<void> {
  if (process.platform !== "win32") return Promise.resolve()
  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", ENCODED_SCRIPT],
      {
        windowsHide: true,
        timeout: TIMEOUT_MS,
        env: { ...process.env, GPDF_TITLE: title, GPDF_BODY: body, GPDF_APP_ID: APP_ID },
      },
      () => resolve(),
    )
  })
}
