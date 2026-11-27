// `chart` pages on the shared hybrid frame (header band, Name/Date pill,
// instruction, corner motifs — worksheet.js `page`): the chart title and the
// code-drawn chart (chart-page.js DRAW) as one full-width block, then the
// questions as the same numbered rows the `questions` layout prints. No
// illustration: the chart is the picture. If the questions cannot fit even at
// the smallest size, renderChartPageSvg falls back to the legacy chartPageSvg.
import { page, questionRow, textBox } from './worksheet.js'
import { textEl, r1 } from './decor.js'
import { fitLine, measureText, cleanText, LayoutOverflowError } from './measure.js'
import { DRAW, chartBoxHeight, chartNoun, chartPageSvg } from '../chart-page.js'

function chartBlock(chart, fallbackTitle, pal) {
  return {
    floatable: false,
    span: true,
    build(width) {
      const title = fitLine(cleanText(chart.title || fallbackTitle || '').trim(), { width, max: 32, min: 18, bold: true })
      const titleH = title.text ? title.size * 1.6 : 0
      const bodyH = chartBoxHeight(chart)
      return {
        h: titleH + bodyH,
        render(x, y) {
          let svg = ''
          const boxes = []
          if (title.text) {
            const base = y + title.size * 1.05
            const w = measureText(title.text, title.size, { bold: true })
            svg += textEl(x + width / 2, base, title.text, { size: title.size, weight: 'bold', fill: pal.c, anchor: 'middle' })
            boxes.push(textBox(x + width / 2 - w / 2, base, w, title.size))
          }
          const top = y + titleH
          svg += `<g class="chart-body">${DRAW[chart.type](chart, pal.c, r1(x), r1(top), r1(x + width), r1(top + bodyH))}</g>`
          boxes.push({ kind: 'figure', x, y: top, w: width, h: bodyH })
          return { svg, boxes }
        },
      }
    },
  }
}

/** Chart page from a page whose content has a valid `chart` + questions. Throws LayoutOverflowError. */
export function chartLayoutPageSvg(plan, pg) {
  const chart = pg.content.chart
  const qs = pg.content.questions ?? []
  return page(plan, pg, {
    art: null,
    instructionText: `Use the ${chartNoun(chart)} to answer the questions.`,
    blocksFor: (s, pal) => [chartBlock(chart, pg.content.title, pal), ...qs.map((q, i) => questionRow(q, s, pal, i))],
    twoColumn: qs.length >= 2,
  })
}

/** SVG for a chart page: the shared hybrid frame, or the legacy page when it does not fit. */
export function renderChartPageSvg(plan, pg) {
  try {
    return chartLayoutPageSvg(plan, pg).svg
  } catch (err) {
    if (!(err instanceof LayoutOverflowError)) throw err
    return chartPageSvg(plan, pg)
  }
}
