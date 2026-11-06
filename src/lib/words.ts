/** Comparação tolerante de nomes de campo (sem acento, maiúsculas e pequenos erros de digitação). */

export function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
}

/** Distância de edição (inserir, remover, trocar letra). */
export function distance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]
    prev[0] = i
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j]
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1))
      diag = tmp
    }
  }
  return prev[b.length]
}

/** Tolerância por tamanho da palavra: curtas aceitam 1 erro, longas até 2. */
export function near(token: string, word: string): boolean {
  const limit = word.length >= 7 ? 2 : 1
  return distance(token, word) <= limit
}

export function nearAny(token: string, words: string[]): boolean {
  return words.some((w) => near(token, w))
}

/** Divide `dataEHora`, `data_por-extenso`, `Data.Hoje` em palavras minúsculas sem acento. */
export function tokenize(name: string): string[] {
  return normalize(name.replace(/([a-zà-ÿ])([A-Z])/g, "$1 $2"))
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

/**
 * O nome tem alguma destas palavras? Aceita erro de digitação (`nmoe`) e palavra colada
 * em outra (`nomecliente`, `cpfdocliente`); palavras curtas só valem coladas se tiverem 3+ letras.
 */
export function hasWord(name: string, words: string[]): boolean {
  const tokens = tokenize(name)
  return tokens.some((token) =>
    words.some((word) => {
      if (near(token, word)) return true
      return word.length >= 3 && token.length > word.length && token.includes(word)
    }),
  )
}
