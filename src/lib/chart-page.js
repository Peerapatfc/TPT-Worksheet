// Code-drawn chart pages (picture graph, bar graph, data table) + their questions.
// gpt-image-2 does not draw icon counts or bar heights reliably, and the vision
// QA/reconcile models can't count them either (they echo the spec), so pages
// whose questions read chart data are rendered from structured data instead.
// The answer key is built from the same numbers, so it always matches the page.
import { PAGE_W, pageSvg, text, wrapText, escapeXml, safeColor, FONT } from './svg-templates.js'

export const CHART_TYPES = ['pictograph', 'bar', 'table']
export const CHART_ICONS = ['circle', 'star', 'square', 'heart', 'triangle']
// Icons the pictograph can draw: the model-selectable ones plus 'snowflake', set by
// fitChartIcon when the page's wording names snowflakes (not offered to the model).
export const DRAWABLE_ICONS = [...CHART_ICONS, 'snowflake']
export const CHART_LIMITS = {
  pictograph: { maxCategories: 6, maxValue: 12 },
  bar: { maxCategories: 6, maxValue: 20 },
  table: { maxCategories: 8, maxValue: 9999 },
}

/** Structural problems with a chart, as strings (empty = valid). Pure. */
export function validateChart(chart) {
  if (!chart || typeof chart !== 'object') return ['chart is not an object']
  const issues = []
  if (!CHART_TYPES.includes(chart.type)) return [`chart type "${chart.type}" must be one of ${CHART_TYPES.join(', ')}`]
  const { maxCategories, maxValue } = CHART_LIMITS[chart.type]
  const cats = chart.categories
  if (!Array.isArray(cats) || cats.length < 2) return ['chart needs at least 2 categories']
  if (cats.length > maxCategories) issues.push(`${chart.type} has ${cats.length} categories (max ${maxCategories})`)
  for (const c of cats) {
    if (!String(c?.label ?? '').trim()) issues.push('chart category with an empty label')
    if (!Number.isInteger(c?.value) || c.value < 0 || c.value > maxValue) {
      issues.push(`chart value for "${c?.label}" must be a whole number 0–${maxValue} (got ${c?.value})`)
    }
  }
  return issues
}

/**
 * Make an invalid chart drawable without changing any value. The model often
 * writes realistic numbers (40, 50) beyond the bar/picture-graph limits; if such a
 * chart were dropped the page would be drawn by the image model, which gets the
 * counts wrong while the answer key uses the real data. A table holds the same
 * numbers exactly, so an over-limit bar/pictograph becomes a table. Returns
 * { chart, changed }; `chart` is null when it cannot be repaired (bad values,
 * fewer than 2 or more than the table's row limit). Pure — exported for unit testing.
 */
export function repairChart(chart) {
  if (validateChart(chart).length === 0) return { chart, changed: false }
  const cats = Array.isArray(chart?.categories) ? chart.categories : []
  const table = CHART_LIMITS.table
  const drawable = cats.length >= 2 && cats.length <= table.maxCategories &&
    cats.every(c => String(c?.label ?? '').trim() && Number.isInteger(c?.value) && c.value >= 0 && c.value <= table.maxValue)
  if (!drawable) return { chart: null, changed: false }
  const { icon, labelHeader, valueHeader, ...rest } = chart
  return { chart: { ...rest, type: 'table', labelHeader, valueHeader }, changed: true }
}

// ---- icons ---------------------------------------------------------------

export function iconSvg(shape, cx, cy, r, color) {
  const attrs = `fill="${color}" class="chart-icon"`
  switch (shape) {
    case 'square':
      return `<rect x="${cx - r * 0.85}" y="${cy - r * 0.85}" width="${r * 1.7}" height="${r * 1.7}" rx="${r * 0.25}" ${attrs}/>`
    case 'triangle':
      return `<polygon points="${cx},${cy - r} ${cx + r * 0.95},${cy + r * 0.8} ${cx - r * 0.95},${cy + r * 0.8}" ${attrs}/>`
    case 'star': {
      const pts = Array.from({ length: 10 }, (_, i) => {
        const a = -Math.PI / 2 + (i * Math.PI) / 5
        const rr = i % 2 === 0 ? r : r * 0.45
        return `${(cx + rr * Math.cos(a)).toFixed(1)},${(cy + rr * Math.sin(a)).toFixed(1)}`
      })
      return `<polygon points="${pts.join(' ')}" ${attrs}/>`
    }
    case 'snowflake': {
      // Six spokes, each with a small V branch (stroked, so it stays light and simple).
      let d = ''
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3
        const [ux, uy] = [Math.cos(a), Math.sin(a)]
        const [bx, by] = [cx + ux * r * 0.55, cy + uy * r * 0.55]
        d += `M ${cx} ${cy} L ${(cx + ux * r).toFixed(1)} ${(cy + uy * r).toFixed(1)}`
        for (const s of [-1, 1]) {
          const b = a + s * 0.75
          d += ` M ${bx.toFixed(1)} ${by.toFixed(1)} L ${(bx + Math.cos(b) * r * 0.35).toFixed(1)} ${(by + Math.sin(b) * r * 0.35).toFixed(1)}`
        }
        d += ' '
      }
      return `<path d="${d}" fill="none" stroke="${color}" stroke-width="${(r * 0.22).toFixed(1)}" stroke-linecap="round" class="chart-icon"/>`
    }
    case 'heart':
      return `<path d="M ${cx} ${cy + r * 0.85} C ${cx - r * 1.3} ${cy - r * 0.1}, ${cx - r * 0.6} ${cy - r * 1.05}, ${cx} ${cy - r * 0.35} C ${cx + r * 0.6} ${cy - r * 1.05}, ${cx + r * 1.3} ${cy - r * 0.1}, ${cx} ${cy + r * 0.85} Z" ${attrs}/>`
    default:
      return `<circle cx="${cx}" cy="${cy}" r="${r * 0.9}" ${attrs}/>`
  }
}

/**
 * The unit word of a chart, without a key sentence the model sometimes writes
 * into it ("Each circle = 1 item" → "item", "1 book" → "book"). Pure.
 */
export function chartUnit(unit) {
  let u = String(unit ?? '').trim()
  const eq = u.match(/=\s*(.*)$/)
  if (eq) u = eq[1]
  return u.replace(/^\d+\s+/, '').replace(/[.\s]+$/, '').trim()
}

// ---- charts (drawn inside the box x0..x1, y0..y1) --------------------------

const LABEL_COLOR = '#222'
const GRID = '#cfcfcf'

function pictograph(chart, color, x0, y0, x1, y1) {
  const icon = DRAWABLE_ICONS.includes(chart.icon) ? chart.icon : 'circle'
  const n = chart.categories.length
  const keyH = 56
  const rowH = Math.min(92, (y1 - y0 - keyH) / n)
  const labelW = 230
  // Shrink the icons so the longest row (up to maxValue icons) stays inside x1.
  const maxV = Math.max(1, ...chart.categories.map(c => c.value))
  const r = Math.max(4, Math.min(rowH * 0.34, 24, ((x1 - x0 - labelW - 30) / maxV - 10) / 2))
  const step = r * 2 + 10
  let out = ''
  chart.categories.forEach((c, i) => {
    const top = y0 + i * rowH
    const cy = top + rowH / 2
    out += `<rect x="${x0}" y="${top}" width="${x1 - x0}" height="${rowH}" fill="${i % 2 ? '#fff' : '#f4f4f4'}" stroke="${GRID}"/>`
    const lines = wrapText(c.label, labelW - 20, 26, true).slice(0, 2)
    lines.forEach((l, j) => {
      out += text(x0 + labelW - 14, cy + 9 + (j - (lines.length - 1) / 2) * 28, l, { size: 26, weight: 'bold', fill: LABEL_COLOR, anchor: 'end' })
    })
    out += `<line x1="${x0 + labelW}" y1="${top}" x2="${x0 + labelW}" y2="${top + rowH}" stroke="${GRID}"/>`
    for (let k = 0; k < c.value; k++) out += iconSvg(icon, x0 + labelW + 20 + r + k * step, cy, r, color)
  })
  const keyY = y0 + n * rowH + keyH / 2 + 4
  const u = chartUnit(chart.unit)
  const kr = Math.max(r, 14)
  // "Key:  Each ● = 1 item" — said once, whatever the model wrote into `unit`.
  out += text(x0, keyY + 9, 'Key:', { size: 26, weight: 'bold', fill: LABEL_COLOR })
  out += text(x0 + labelW + 10, keyY + 9, 'Each', { size: 26, weight: 'bold', fill: LABEL_COLOR, anchor: 'end' })
  out += iconSvg(icon, x0 + labelW + 20 + kr, keyY, kr * 0.8, color).replace('class="chart-icon"', 'class="chart-key"')
  out += text(x0 + labelW + 20 + kr * 2 + 14, keyY + 9, `= 1${u ? ` ${u}` : ''}`, { size: 26, weight: 'bold', fill: LABEL_COLOR })
  return out
}

function niceMax(max) {
  const step = max <= 10 ? 1 : 2
  return { top: Math.max(step * 2, Math.ceil(max / step) * step), step }
}

function bar(chart, color, x0, y0, x1, y1) {
  const n = chart.categories.length
  const axisX = x0 + 70
  const baseY = y1 - 70
  const topY = y0 + 10
  const { top, step } = niceMax(Math.max(...chart.categories.map(c => c.value)))
  const yFor = v => baseY - ((baseY - topY) * v) / top
  let out = ''
  for (let v = 0; v <= top; v += step) {
    const y = yFor(v)
    out += `<line x1="${axisX}" y1="${y}" x2="${x1}" y2="${y}" stroke="${GRID}"/>`
    out += text(axisX - 12, y + 8, String(v), { size: 22, fill: LABEL_COLOR, anchor: 'end' })
  }
  const unit = chartUnit(chart.unit)
  if (unit) {
    out += `<text x="${x0 + 14}" y="${(topY + baseY) / 2}" font-family="${FONT}" font-size="22" font-weight="bold" fill="${LABEL_COLOR}" text-anchor="middle" transform="rotate(-90 ${x0 + 14} ${(topY + baseY) / 2})">${escapeXml(`Number of ${unit}`)}</text>`
  }
  const slot = (x1 - axisX) / n
  const barW = Math.min(110, slot * 0.6)
  chart.categories.forEach((c, i) => {
    const cx = axisX + slot * (i + 0.5)
    const y = yFor(c.value)
    out += `<rect x="${cx - barW / 2}" y="${y}" width="${barW}" height="${baseY - y}" fill="${color}" class="chart-bar" data-value="${c.value}"/>`
    wrapText(c.label, slot - 10, 22, true).slice(0, 2).forEach((l, j) => {
      out += text(cx, baseY + 30 + j * 26, l, { size: 22, weight: 'bold', fill: LABEL_COLOR, anchor: 'middle' })
    })
  })
  out += `<line x1="${axisX}" y1="${topY}" x2="${axisX}" y2="${baseY}" stroke="${LABEL_COLOR}" stroke-width="3"/>`
  out += `<line x1="${axisX}" y1="${baseY}" x2="${x1}" y2="${baseY}" stroke="${LABEL_COLOR}" stroke-width="3"/>`
  return out
}

function table(chart, color, x0, y0, x1, y1) {
  const n = chart.categories.length
  const w = Math.min(640, x1 - x0)
  const left = (x0 + x1) / 2 - w / 2
  const rowH = Math.min(64, (y1 - y0) / (n + 1))
  const split = left + w * 0.62
  let out = `<rect x="${left}" y="${y0}" width="${w}" height="${rowH}" fill="${color}"/>`
  // Shrink a long header until it fits its column ("Number of Attendees" was cut to "Number of Attende").
  const header = (label, colW, cx) => {
    let size = 26
    while (size > 16 && wrapText(label, colW - 20, size, true).length > 1) size -= 2
    return text(cx, y0 + rowH / 2 + 9, label, { size, weight: 'bold', fill: '#fff', anchor: 'middle' })
  }
  out += header(chart.labelHeader || 'Item', split - left, (left + split) / 2)
  const unit = chartUnit(chart.unit)
  out += header(chart.valueHeader || (unit ? `Number of ${unit}` : 'Number'), left + w - split, (split + left + w) / 2)
  chart.categories.forEach((c, i) => {
    const top = y0 + (i + 1) * rowH
    out += `<rect x="${left}" y="${top}" width="${w}" height="${rowH}" fill="${i % 2 ? '#fff' : '#f4f4f4'}" stroke="${GRID}" class="chart-row"/>`
    out += text((left + split) / 2, top + rowH / 2 + 9, wrapText(c.label, split - left - 20, 26)[0], { size: 26, fill: LABEL_COLOR, anchor: 'middle' })
    out += text((split + left + w) / 2, top + rowH / 2 + 9, String(c.value), { size: 26, weight: 'bold', fill: LABEL_COLOR, anchor: 'middle' })
  })
  out += `<line x1="${split}" y1="${y0}" x2="${split}" y2="${y0 + (n + 1) * rowH}" stroke="${GRID}"/>`
  out += `<rect x="${left}" y="${y0}" width="${w}" height="${(n + 1) * rowH}" fill="none" stroke="${color}" stroke-width="3"/>`
  return out
}

export const DRAW = { pictograph, bar, table }

/** Height a chart of this type takes when drawn by DRAW (box height y1 - y0). Pure. */
export function chartBoxHeight(chart) {
  const n = chart.categories.length
  return {
    table: Math.min(64, 545 / (n + 1)) * (n + 1),
    pictograph: Math.min(92, (545 - 56) / n) * n + 56,
    bar: 545,
  }[chart.type]
}

/** "picture graph" / "bar graph" / "table" for the instruction. Pure. */
export const chartNoun = (chart) => (chart.type === 'table' ? 'table' : chart.type === 'bar' ? 'bar graph' : 'picture graph')

// ---- questions with answer lines --------------------------------------------

export function layoutQuestions(questions, scale, width) {
  const size = 27 * scale
  const indent = 52 * scale
  const items = []
  let y = 0
  for (const q of questions) {
    // A newline in the question text starts a new line (e.g. multiple-choice options).
    const lines = String(q.question).split('\n').flatMap(part => wrapText(part, width - indent, size))
    y += size * 1.2
    items.push({ kind: 'num', y, text: `${q.num}.`, size })
    lines.forEach((l, i) => items.push({ kind: 'q', y: y + i * size * 1.25, text: l, size, indent }))
    y += (lines.length - 1) * size * 1.25 + size * 1.7
    items.push({ kind: 'line', y, indent })
    y += size * 0.5
  }
  return { items, height: y }
}

/**
 * Build a chart worksheet page: frame/header, instruction, chart title, the
 * code-drawn chart, then each question with a blank answer line. Pure.
 */
export function chartPageSvg(plan, page) {
  const color = safeColor(plan.themeColor)
  const chart = page.content.chart
  const left = 80
  const right = PAGE_W - 80
  const noun = chartNoun(chart)

  let body = text(left, 196, `Use the ${noun} to answer the questions.`, { size: 27, weight: 'bold', fill: LABEL_COLOR })
  // Shrink a long chart title until it fits on one line (never truncate it).
  const title = chart.title || page.content.title || ''
  let titleSize = 34
  while (titleSize > 20 && wrapText(title, right - left, titleSize, true).length > 1) titleSize -= 2
  body += text(PAGE_W / 2, 252, title, { size: titleSize, weight: 'bold', fill: color, anchor: 'middle' })
  const chartBottom = 285 + chartBoxHeight(chart)
  body += DRAW[chart.type](chart, color, left, 285, right, chartBottom)

  const qTop = chartBottom + 30
  const available = 1480 - qTop
  let scale = 1
  let layout = layoutQuestions(page.content.questions ?? [], scale, right - left)
  while (layout.height > available && scale > 0.5) {
    scale -= 0.05
    layout = layoutQuestions(page.content.questions ?? [], scale, right - left)
  }
  body += layout.items.map(it => {
    const y = qTop + it.y
    if (it.kind === 'num') return text(left, y, it.text, { size: it.size, weight: 'bold', fill: color })
    if (it.kind === 'q') return text(left + it.indent, y, it.text, { size: it.size, fill: LABEL_COLOR })
    return `<line x1="${left + it.indent}" y1="${y}" x2="${right}" y2="${y}" stroke="#888" stroke-width="2"/>`
  }).join('')

  return pageSvg(plan, `Page ${page.pageNum} of ${plan.pageCount}`, body)
}

// ---- wording that must match what is drawn ---------------------------------

const TYPE_WORD = { pictograph: 'Pictograph', bar: 'Bar Graph', table: 'Table' }
const TYPE_OF_WORD = [
  [/\b(?:picture ?graph|pictograph|picture chart)\b/gi, 'pictograph'],
  [/\b(?:bar ?graph|bar ?chart)\b/gi, 'bar'],
  [/\b(?:data table|tally (?:chart|table)|frequency table|table)\b/gi, 'table'],
]

/** The text with chart-type words ("Bar Graph") replaced by the type actually drawn. Pure. */
export function fitChartTypeWords(text, type) {
  const want = TYPE_WORD[type]
  if (!want || !text) return text
  let t = String(text)
  for (const [re, kind] of TYPE_OF_WORD) if (kind !== type) t = t.replace(re, want)
  // A bare "Graph"/"Chart" over a table is wrong; over a pictograph/bar it is fine.
  if (type === 'table') t = t.replace(/\b(?:graph|chart)\b/gi, want)
  return t.replace(/\b(Table|Bar Graph|Pictograph)(\s+\1)+\b/gi, '$1')
}

const ICON_NOUNS = { snowflake: 'snowflake', star: 'star', heart: 'heart', circle: 'circle', dot: 'circle', square: 'square', triangle: 'triangle' }
const ICON_WORDING = /\b([a-z]+?)(s?)\s+icons?\b|\beach\s+([a-z]+)\s*=/gi

/**
 * Make a pictograph's wording agree with its icon. A noun the title/unit/questions
 * name that we can draw ("snowflake icons") switches the icon; any other mismatched
 * noun ("acorn icons") is rewritten to the drawn icon. Returns { chart, questions, changed }. Pure.
 */
export function fitChartIcon(chart, questions = []) {
  if (chart?.type !== 'pictograph') return { chart, questions, changed: false }
  const texts = [chart.title, chart.unit, ...questions.map(q => q.question)].map(v => String(v ?? ''))
  let icon = DRAWABLE_ICONS.includes(chart.icon) ? chart.icon : 'circle'
  for (const tx of texts) {
    for (const m of tx.matchAll(ICON_WORDING)) {
      const noun = ICON_NOUNS[String(m[1] ?? m[3]).toLowerCase()]
      if (noun && noun !== icon) { icon = noun; break }
    }
    if (icon !== chart.icon) break
  }
  const fix = (tx) => (tx == null ? tx : String(tx).replace(ICON_WORDING, (all, a, pl, b) => {
    const w = String(a ?? b)
    if (ICON_NOUNS[w.toLowerCase()] === icon) return all
    return b ? all.replace(b, icon) : `${icon}${pl} icon${/icons/i.test(all) ? 's' : ''}`
  }))
  const next = { ...chart, icon, ...(chart.title ? { title: fix(chart.title) } : {}), ...(chart.unit ? { unit: fix(chart.unit) } : {}) }
  const qs = questions.map(q => ({ ...q, question: fix(q.question) }))
  const changed = icon !== chart.icon || next.title !== chart.title || next.unit !== chart.unit || qs.some((q, i) => q.question !== questions[i].question)
  return { chart: next, questions: qs, changed }
}
