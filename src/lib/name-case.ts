/** Campo cujo nome digitado em MAIÚSCULAS é convertido para "Nome Próprio". */
export const NAME_CASE_FIELD = "nome_cliente"

/** Preposições e conjunção que ficam em minúsculas no meio do nome. */
const LOWERCASE_WORDS = new Set(["da", "das", "de", "do", "dos", "e"])

/** Sufixos em algarismos romanos que continuam em maiúsculas (ex.: "Pedro II"). */
const ROMAN = new Set(["II", "III", "IV", "VI", "VII", "VIII", "IX"])

export function isNameCaseField(fieldName: string): boolean {
  return fieldName.trim().toLowerCase() === NAME_CASE_FIELD
}

/** Só vale a conversão se houver letras e todas estiverem em maiúsculas. */
function isAllCaps(text: string): boolean {
  return /\p{L}/u.test(text) && text === text.toLocaleUpperCase("pt-BR") && text !== text.toLocaleLowerCase("pt-BR")
}

function capitalize(word: string): string {
  // Também maiúscula após hífen ou apóstrofo (Maria-Clara, D'Ávila).
  return word
    .toLocaleLowerCase("pt-BR")
    .replace(/(^|[-'’])(\p{L})/gu, (_, sep: string, letter: string) => sep + letter.toLocaleUpperCase("pt-BR"))
}

/**
 * "JOÃO DA SILVA ARAÚJO" → "João da Silva Araújo". Devolve `null` quando o texto não está todo em
 * maiúsculas (o que o usuário digitou em minúsculas/misto fica como está) ou já sairia igual.
 */
export function toProperName(text: string): string | null {
  const clean = text.trim().replace(/\s+/g, " ")
  if (!isAllCaps(clean)) return null
  const result = clean
    .split(" ")
    .map((word, index) => {
      if (ROMAN.has(word)) return word
      const lower = word.toLocaleLowerCase("pt-BR")
      return index > 0 && LOWERCASE_WORDS.has(lower) ? lower : capitalize(word)
    })
    .join(" ")
  return result === text ? null : result
}
