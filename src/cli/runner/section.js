/** A title, and its lines below it, or nothing when it has none. */
export function section(title, lines) {
  if (!lines.length) return ""
  return `\n${title}:\n${lines.map(line => `  ${line}\n`).join("")}`
}
