// Code-drawn analog clock pages ("What time does the clock show?").
// gpt-image-2 draws clock hands at the wrong time, so the page is rendered from
// structured data and the questions/answers are generated from the same numbers:
// the answer key can never disagree with the picture.
import { PAGE_W, pageSvg, text, wrapText, safeColor } from './svg-templates.js'

export const CLOCK_MINUTES = [0, 15, 30, 45]
export const CLOCK_LIMITS = { minClocks: 2, maxClocks: 6 }
const LABEL_COLOR = '#222'
const LETTERS = 'ABCDEF'

/** "3:30" — the answer text for a clock. Pure. */
export const formatTime = ({ hour, minute }) => `${hour}:${String(minute).padStart(2, '0')}`

/** Structural problems with a clock block, as strings (empty = valid). Pure. */
export function validateClock(clock) {
  if (!clock || typeof clock !== 'object') return ['clock is not an object']
  const list = clock.clocks
  if (!Array.isArray(list) || list.length < CLOCK_LIMITS.minClocks) return [`clock needs at least ${CLOCK_LIMITS.minClocks} clocks`]
  const issues = []
  if (list.length > CLOCK_LIMITS.maxClocks) issues.push(`clock has ${list.length} clocks (max ${CLOCK_LIMITS.maxClocks})`)
  list.forEach((c, i) => {
    if (!Number.isInteger(c?.hour) || c.hour < 1 || c.hour > 12) issues.push(`clock ${i + 1} hour must be a whole number 1–12 (got ${c?.hour})`)
    if (!CLOCK_MINUTES.includes(c?.minute)) issues.push(`clock ${i + 1} minute must be one of ${CLOCK_MINUTES.join(', ')} (got ${c?.minute})`)
  })
  return issues
}

/** Questions + answers derived from the drawn clocks (never model-written). Pure. */
export function clockQuestions(clock) {
  return clock.clocks.map((c, i) => ({
    num: i + 1,
    question: `What time does clock ${LETTERS[i]} show?`,
    answer: formatTime(c),
  }))
}

/** Hand angles in degrees clockwise from 12. Pure. */
export function handAngles({ hour, minute }) {
  return { hour: ((hour % 12) + minute / 60) * 30, minute: minute * 6 }
}

function polar(cx, cy, len, deg) {
  const a = (deg * Math.PI) / 180
  return [cx + len * Math.sin(a), cy - len * Math.cos(a)]
}

function clockFace(cx, cy, r, color, time) {
  let out = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#fff" stroke="${color}" stroke-width="6"/>`
  for (let i = 0; i < 60; i++) {
    const major = i % 5 === 0
    const [x1, y1] = polar(cx, cy, r - (major ? 12 : 7), i * 6)
    const [x2, y2] = polar(cx, cy, r - 3, i * 6)
    out += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${major ? LABEL_COLOR : '#888'}" stroke-width="${major ? 3 : 1.5}"/>`
  }
  const size = Math.round(r * 0.22)
  for (let n = 1; n <= 12; n++) {
    const [x, y] = polar(cx, cy, r - 30, n * 30)
    out += text(x, y + size * 0.35, String(n), { size, weight: 'bold', fill: LABEL_COLOR, anchor: 'middle' })
  }
  const angles = handAngles(time)
  const [hx, hy] = polar(cx, cy, r * 0.4, angles.hour)
  const [mx, my] = polar(cx, cy, r * 0.6, angles.minute)
  out += `<line x1="${cx}" y1="${cy}" x2="${hx.toFixed(1)}" y2="${hy.toFixed(1)}" stroke="${LABEL_COLOR}" stroke-width="9" stroke-linecap="round"/>`
  out += `<line x1="${cx}" y1="${cy}" x2="${mx.toFixed(1)}" y2="${my.toFixed(1)}" stroke="${color}" stroke-width="5" stroke-linecap="round"/>`
  out += `<circle cx="${cx}" cy="${cy}" r="7" fill="${LABEL_COLOR}"/>`
  return out
}

/** Clock worksheet page: instruction, title, a labelled grid of clocks with a time line under each. Pure. */
export function clockPageSvg(plan, page) {
  const color = safeColor(plan.themeColor)
  const { clocks } = page.content.clock
  const left = 80
  const right = PAGE_W - 80
  const title = page.content.clock.title || page.content.title || ''

  let body = text(left, 196, 'Write the time shown on each clock.', { size: 27, weight: 'bold', fill: LABEL_COLOR })
  let titleSize = 34
  while (titleSize > 20 && wrapText(title, right - left, titleSize, true).length > 1) titleSize -= 2
  body += text(PAGE_W / 2, 252, title, { size: titleSize, weight: 'bold', fill: color, anchor: 'middle' })

  const r = 118
  const colX = [left + (right - left) / 4, left + ((right - left) * 3) / 4]
  const rowH = 365
  clocks.forEach((c, i) => {
    const cx = colX[i % 2]
    const top = 300 + Math.floor(i / 2) * rowH
    const cy = top + r + 10
    body += `<circle cx="${cx - r - 8}" cy="${top + 16}" r="22" fill="${color}"/>`
    body += text(cx - r - 8, top + 16 + 9, LETTERS[i], { size: 26, weight: 'bold', fill: '#fff', anchor: 'middle' })
    body += clockFace(cx, cy, r, color, c)
    const ly = cy + r + 52
    body += `<line x1="${cx - 84}" y1="${ly}" x2="${cx - 12}" y2="${ly}" stroke="#888" stroke-width="2"/>`
    body += text(cx, ly - 2, ':', { size: 34, weight: 'bold', fill: LABEL_COLOR, anchor: 'middle' })
    body += `<line x1="${cx + 12}" y1="${ly}" x2="${cx + 84}" y2="${ly}" stroke="#888" stroke-width="2"/>`
  })

  return pageSvg(plan, `Page ${page.pageNum} of ${plan.pageCount}`, body)
}
