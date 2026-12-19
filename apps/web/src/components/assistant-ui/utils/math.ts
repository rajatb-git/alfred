/**
 * Models write maths as \( … \) and \[ … \]; remark-math reads $$ … $$, inline or on lines
 * of their own. Code is left as it is, and a single $ stays money.
 */
export function normaliseMath(text: string): string {
  return text
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/)
    .map((part, index) =>
      index % 2 === 1
        ? part
        : part
            .replace(/\\\[([\s\S]+?)\\\]/g, (_, body: string) => `\n$$\n${body.trim()}\n$$\n`)
            .replace(/\\\(([\s\S]+?)\\\)/g, (_, body: string) => `$$${body.trim()}$$`),
    )
    .join("");
}
