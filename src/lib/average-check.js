// Average/mean questions must come out to a whole number: a decimal average cannot be
// written in a blank, so the model "rounds" and the answer is wrong (12,13,20,25 → 17.5).
// Narrow on purpose: numbers are only read where they are clearly the data; otherwise
// the check stays silent rather than false-reject.

export const WHOLE_AVERAGE_HINT = 'averages must come out to a whole number — choose data that divides evenly'

const AVG_RE = /\b(average|averages|mean)\b/i
const NUM_RE = /-?\d+(?:\.\d+)?/g
const numbers = (text) => (String(text ?? '').match(NUM_RE) ?? []).map(Number)
const isNumeric = (t) => /^\s*-?\d+(?:\.\d+)?\s*$/.test(String(t ?? ''))

/** True when sum/n is a whole number (float-safe). */
export const averageIsWhole = (nums) => nums.length > 0 && Math.abs(nums.reduce((a, b) => a + b, 0) / nums.length % 1) < 1e-9

/**
 * Data a question's average is taken over, or null when it cannot be read reliably:
 * the numbers in the sentence itself (≥2), else the single all-numeric column of a
 * table. A numeric word bank is NOT used: it holds the other blanks' answers too, so
 * its average says nothing about the data (false rejects).
 */
function dataFor(question, { table } = {}) {
  const inline = numbers(question)
  if (inline.length >= 2) return inline
  if (table) {
    const cols = table.columns.map((_, j) => table.rows.map(r => { const c = r[j]; return c && typeof c === 'object' ? c.answer : c }))
    const numeric = cols.filter(col => col.length >= 3 && col.every(isNumeric))
    if (numeric.length === 1) return numeric[0].map(Number)
  }
  return null
}

/** Issues for average/mean questions whose data does not divide evenly. Pure. */
export function averageIssues(layout, spec = {}, questions = []) {
  const ctx = layout === 'fill_blank' ? {} : layout === 'table_fill' ? { table: spec } : null
  if (!ctx) return []
  const asked = layout === 'table_fill' ? spec.questions ?? [] : questions ?? []
  const issues = []
  for (const q of asked) {
    if (!AVG_RE.test(q.question ?? '')) continue
    const data = dataFor(q.question, ctx)
    if (data && !averageIsWhole(data)) issues.push(`q${q.num} asks for an average of ${data.join(', ')} which is not a whole number — ${WHOLE_AVERAGE_HINT}`)
  }
  return issues
}
