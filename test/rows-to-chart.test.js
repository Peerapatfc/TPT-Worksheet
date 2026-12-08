// 2026-11-29 K set p2: Groq wrote "How many acorns are in the first row?" on a
// questions page three times; each attempt was rejected ("refers to something not
// printed") without saying how to fix it, so the page fell to the legacy renderer
// (no Name/Date, "Page 2 of 9" header). The rows only exist on a chart page.
import { describe, it, expect } from 'vitest'
import { normalizeHybridPage, validateHybridPage } from '../src/steps/hybrid-content.js'

const questions = [
  { num: 1, question: 'How many acorns are in the first row?', answer: '7' },
  { num: 2, question: 'How many acorns are in the second row?', answer: '9' },
  { num: 3, question: 'How many acorns are in the third row?', answer: '5' },
  { num: 4, question: 'How many more acorns are in the second row than in the third row?', answer: '4' },
]

describe('E: questions about rows of objects belong on a chart page', () => {
  it('the rejection of a row question on a questions page says to use a chart layout', () => {
    const issues = validateHybridPage(normalizeHybridPage({ pageNum: 2, title: 'Count the Acorns', layout: 'questions', questions }))
    expect(issues.some(i => /first row/.test(i))).toBe(true)
    expect(issues[0]).toMatch(/layout "chart"/)
    expect(issues[0]).toMatch(/pictograph/)
  })

  it('the same questions on a pictograph whose categories are the rows validate', () => {
    const chart = { type: 'pictograph', title: 'How many acorns?', icon: 'circle', categories: [{ label: 'Row 1', value: 7 }, { label: 'Row 2', value: 9 }, { label: 'Row 3', value: 5 }] }
    const issues = validateHybridPage(normalizeHybridPage({ pageNum: 2, title: 'Count the Acorns', layout: 'chart', chart, questions }))
    expect(issues).toEqual([])
  })

  it('no chart hint for a question that reads a story', () => {
    const issues = validateHybridPage(normalizeHybridPage({ pageNum: 2, title: 'Story', layout: 'questions', questions: [
      { num: 1, question: 'According to the story, who ran fastest?', answer: 'Sam' },
      { num: 2, question: 'How many legs does a spider have?', answer: '8' },
      { num: 3, question: 'What do bees make?', answer: 'honey' },
    ] }))
    expect(issues.join(' ')).not.toMatch(/layout "chart"/)
  })
})
