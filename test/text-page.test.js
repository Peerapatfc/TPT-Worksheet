import { describe, it, expect } from 'vitest'
import { textPageSvg } from '../src/lib/text-page.js'
import { isTextPage } from '../src/steps/generate-pages.js'

const plan = { setTitle: 'Winter Temps', gradeLevel: 'Grade 4', pageCount: 6, themeColor: '#1D4ED8' }
const page = (n) => ({ pageNum: 2, type: 'worksheet', filename: 'w', content: { title: 'Convert & Compare', questions: Array.from({ length: n }, (_, i) => ({ num: i + 1, question: `Question number ${i + 1}?`, answer: 'x' })) } })

describe('textPageSvg', () => {
  it('prints title and every question, escaped, and never the answers', () => {
    const svg = textPageSvg(plan, page(4))
    expect(svg).toContain('Convert &amp; Compare')
    for (let i = 1; i <= 4; i++) expect(svg).toContain(`Question number ${i}?`)
    expect(svg).not.toContain('>x<')
  })
  it('draws one answer line per question and keeps 12 questions on the page', () => {
    const svg = textPageSvg(plan, page(12))
    expect((svg.match(/<line /g) ?? []).length).toBe(12)
    const ys = [...svg.matchAll(/<line [^>]*y1="([\d.]+)"/g)].map(m => +m[1])
    expect(Math.max(...ys)).toBeLessThan(1500)
  })
})

describe('textPageSvg intro', () => {
  it('prints the intro text and pushes the questions below it', () => {
    const p = page(2)
    const without = textPageSvg(plan, p)
    p.content.intro = 'Word bank: 0, 32, 100, 5/9, melt'
    const withIntro = textPageSvg(plan, p)
    expect(withIntro).toContain('Word bank: 0, 32, 100, 5/9, melt')
    const firstLine = (svg) => +svg.match(/<line [^>]*y1="([\d.]+)"/)[1]
    expect(firstLine(withIntro)).toBeGreaterThan(firstLine(without))
  })
})

describe('textPageSvg line breaks', () => {
  it('starts a new line at a newline in the question text', () => {
    const p = page(1)
    p.content.questions[0].question = 'Pick one?\nA) 0°C   B) 10°C'
    const svg = textPageSvg(plan, p)
    expect(svg).toContain('Pick one?')
    expect(svg).toContain('A) 0°C B) 10°C')
    const y = (t) => +svg.match(new RegExp(`y="([\\d.]+)"[^>]*>${t}`))[1]
    expect(y('A\\) 0°C')).toBeGreaterThan(y('Pick one\\?'))
  })
})

describe('isTextPage', () => {
  it('only routes worksheet/activity pages with questions, and only when enabled', () => {
    expect(isTextPage(page(3), 'code')).toBe(true)
    expect(isTextPage(page(3), undefined)).toBe(false)
    expect(isTextPage(page(0), 'code')).toBe(false)
    expect(isTextPage({ type: 'cover', content: { questions: [{}] } }, 'code')).toBe(false)
  })
})
