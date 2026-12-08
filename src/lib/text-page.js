// Code-drawn text worksheet page (WORKSHEET_RENDERER=code): title, instruction and the
// page's questions with answer lines, in the shared template frame. Free (no image
// model), and the printed text is exactly the plan's text. No illustrations.
import { PAGE_W, pageSvg, text, wrapText, safeColor } from './svg-templates.js'
import { layoutQuestions } from './chart-page.js'

const LABEL_COLOR = '#222'

/** Build a text-only worksheet page. Pure. */
export function textPageSvg(plan, page) {
  const color = safeColor(plan.themeColor)
  const left = 80
  const right = PAGE_W - 80
  const title = page.content.title || ''
  let titleSize = 40
  while (titleSize > 22 && wrapText(title, right - left, titleSize, true).length > 1) titleSize -= 2

  let body = text(PAGE_W / 2, 222, title, { size: titleSize, weight: 'bold', fill: color, anchor: 'middle' })
  body += text(left, 290, 'Name: ______________________    Date: ______________', { size: 26, fill: LABEL_COLOR })
  body += text(left, 350, 'Read each question and write your answer on the line.', { size: 26, weight: 'bold', fill: LABEL_COLOR })

  // Optional shared text for the page (rules, hints, word bank) printed above the questions.
  let qTop = 370
  if (page.content.intro) {
    const lines = wrapText(page.content.intro, right - left - 40, 25)
    const boxH = lines.length * 34 + 30
    body += `<rect x="${left}" y="${qTop - 8}" width="${right - left}" height="${boxH}" rx="10" fill="#f4f4f4" stroke="${color}" stroke-width="2"/>`
    body += lines.map((l, i) => text(left + 20, qTop + 30 + i * 34, l, { size: 25, fill: LABEL_COLOR })).join('')
    qTop += boxH + 24
  }
  const available = 1480 - qTop
  const questions = page.content.questions ?? []
  let scale = 1.25
  let layout = layoutQuestions(questions, scale, right - left)
  while (layout.height > available && scale > 0.5) {
    scale -= 0.05
    layout = layoutQuestions(questions, scale, right - left)
  }
  body += layout.items.map(it => {
    const y = qTop + it.y
    if (it.kind === 'num') return text(left, y, it.text, { size: it.size, weight: 'bold', fill: color })
    if (it.kind === 'q') return text(left + it.indent, y, it.text, { size: it.size, fill: LABEL_COLOR })
    return `<line x1="${left + it.indent}" y1="${y}" x2="${right}" y2="${y}" stroke="#888" stroke-width="2"/>`
  }).join('')

  return pageSvg(plan, `Page ${page.pageNum} of ${plan.pageCount}`, body)
}
