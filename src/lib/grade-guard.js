// Concepts a K–2 set must not teach yet (CCSS grade where each is introduced). The
// 2026-11-29 Kindergarten set had an even/odd sorting page (2.OA.C.3) and its
// listing still said Common Core. Deliberately short and conservative: each entry
// names a concept, not ordinary words ("even a squirrel", "the odd one out").

const CONCEPTS = [
  {
    concept: 'even and odd numbers', grade: 2,
    test: (t) => /\b(?:even|odd)\s+(?:or\s+(?:even|odd)\s+)?numbers?\b/i.test(t) || (/\beven\b/i.test(t) && /\bodd\b/i.test(t) && !/\bodd one out\b/i.test(t)),
  },
  { concept: 'multiplication and division', grade: 3, test: (t) => /\bmultipl(?:y|ying|ied|ication)\b|\btimes tables?\b|\bdivision\b|[×÷]/i.test(t) },
  { concept: 'fractions', grade: 1, test: (t) => /\bfractions?\b|\b\d\s*\/\s*\d\b/i.test(t) },
  { concept: 'decimals', grade: 4, test: (t) => /\bdecimals?\b/i.test(t) },
  { concept: 'negative numbers', grade: 6, test: (t) => /\bnegative numbers?\b|\bintegers?\b/i.test(t) },
]

const GRADE_NAME = (g) => (g === 0 ? 'Kindergarten' : `Grade ${g}`)

/** 0 for Kindergarten, n for "Grade n" / "nth Grade" (the lowest of a range), null if unknown. Pure. */
export function gradeIndex(gradeLevel) {
  const g = String(gradeLevel ?? '').trim()
  if (!g) return null
  if (/\bkinder|^k\b|\bpre-?k\b/i.test(g)) return 0
  const n = g.match(/\d+/)
  return n ? Number(n[0]) : null
}

/** Concepts in `text` that are taught after `gradeLevel`: [{ concept, grade }]. Pure. */
export function aboveGradeConcepts(gradeLevel, text) {
  const g = gradeIndex(gradeLevel)
  if (g === null) return []
  const t = String(text ?? '')
  return CONCEPTS.filter(c => g < c.grade && c.test(t)).map(({ concept, grade }) => ({ concept, grade }))
}

/** One issue line per above-grade concept, for validators. Pure. */
export const aboveGradeIssues = (gradeLevel, text, where = 'this page') =>
  aboveGradeConcepts(gradeLevel, text).map(c => `${where} teaches ${c.concept}, which is taught in ${GRADE_NAME(c.grade)} — too hard for ${GRADE_NAME(gradeIndex(gradeLevel))}; use a ${GRADE_NAME(gradeIndex(gradeLevel))} skill instead`)

/** Prompt line: what a set for this grade must not include (empty when nothing applies). Pure. */
export function gradeGuardLine(gradeLevel) {
  const g = gradeIndex(gradeLevel)
  if (g === null) return ''
  const banned = CONCEPTS.filter(c => g < c.grade).map(c => `${c.concept} (${GRADE_NAME(c.grade)})`)
  return banned.length ? `Stay at ${GRADE_NAME(g)} level: do not include ${banned.join(', ')}.` : ''
}
