/**
 * Models write maths as \( … \) and \[ … \]; remark-math reads $$ … $$, inline or on lines
 * of their own. Code is left as it is, and a single $ stays money unless what it wraps
 * has a backslash, ^ or _ in it.
 */
export function normaliseMath(text: string): string {
  return text
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/)
    .map((part, index) =>
      index % 2 === 1
        ? part
        : part
            .replace(/\\\[([\s\S]+?)\\\]/g, (_, body: string) => `\n$$\n${body.trim()}\n$$\n`)
            .replace(/\\\(([\s\S]+?)\\\)/g, (_, body: string) => `$$${body.trim()}$$`)
            // Single dollars are maths only when what's inside looks like maths, so prices stay as they are.
            .replace(/(?<![$\\])\$(?!\$)([^$\n]+?)\$(?!\$)/g, (span: string, body: string) =>
              /[\\^_]/.test(body) ? `$$${body.trim()}$$` : span,
            ),
    )
    .join("");
}
