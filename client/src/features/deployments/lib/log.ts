/** The lines that contain the text, whatever their case, with their number. */
export function matchingLines(log: string, query: string): Array<{ line: number; text: string }> {
  const q = query.trim().toLowerCase();
  return log.split('\n').flatMap((text, i) => (text.toLowerCase().includes(q) ? [{ line: i + 1, text }] : []));
}
