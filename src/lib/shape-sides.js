// Side counts a student can read straight off a shape's name, and the "N sides"
// headings of a sorting page. Pure.

const SIDES = {
  triangle: 3, square: 4, rectangle: 4, rhombus: 4, trapezoid: 4, parallelogram: 4, quadrilateral: 4, kite: 4,
  pentagon: 5, hexagon: 6, heptagon: 7, octagon: 8, nonagon: 9, decagon: 10, circle: 0, oval: 0,
}
const ADJ = /^(?:an?|the)\s+|\b(?:equilateral|isosceles|scalene|right|acute|obtuse|regular|irregular|large|small|big|little)\s+/g

/** Number of sides a shape name implies ("equilateral triangle" → 3), or null when the word is not a shape. */
export function shapeSides(word) {
  const w = String(word ?? '').toLowerCase().replace(/[^a-z\s-]/g, ' ').replace(ADJ, '').replace(/\s+/g, ' ').trim().replace(/s$/, '')
  return Object.hasOwn(SIDES, w) ? SIDES[w] : null
}

/** Predicate over a side count for headings like "3 sides", "5+ sides", "more than 4 sides", "no sides"; null if not a side-count heading. */
export function sideHeading(heading) {
  const h = String(heading ?? '').toLowerCase().replace(/\s+/g, ' ').trim()
  if (/\b(?:no sides?|0 sides?|curved|round)\b/.test(h) && !/\d\s*\+|more|fewer|less/.test(h.replace(/0 sides?/, ''))) return n => n === 0
  if (!/\b(?:sides?|corners?)\b/.test(h)) return null
  const num = h.match(/\d+/)
  if (!num) return null
  const k = Number(num[0])
  if (/\+|\bor more\b|\bat least\b/.test(h)) return n => n >= k
  if (/\bmore than\b|\bover\b|\babove\b/.test(h)) return n => n > k
  if (/\bor (?:fewer|less)\b|\bat most\b/.test(h)) return n => n <= k
  if (/\b(?:fewer|less) than\b|\bunder\b|\bbelow\b/.test(h)) return n => n < k
  return n => n === k
}

/**
 * Items of a sorting spec (all recognised shapes) sitting under a heading that does not
 * match their side count. Returns null when the headings or items are not all
 * side-count / shape based (caller keeps its own rule).
 */
export function misSortedShapes(spec = {}) {
  const cats = spec.categories ?? []
  const preds = new Map(cats.map(c => [c, sideHeading(c)]))
  if (!cats.length || [...preds.values()].some(p => !p)) return null
  const items = spec.items ?? []
  if (!items.length || items.some(it => shapeSides(it.word) === null)) return null
  return items.filter(it => !preds.get(it.category)?.(shapeSides(it.word)))
}
