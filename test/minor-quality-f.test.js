// Minor defects from the 2026-11-29 K set: "Answer Key (Pages 6)" for one page, a
// "Word Bank" of numbers, and all-the-same answer letters on a multiple-choice page.
import { describe, it, expect } from 'vitest'
import { answerKeySvg } from '../src/lib/svg-templates.js'
import { fillBlankPageSvg } from '../src/lib/layout/worksheet.js'
import { normalizeHybridPage } from '../src/steps/hybrid-content.js'

const plan = { setTitle: 'Acorn Counting', gradeLevel: 'Kindergarten', themeColor: '#6A1B9A', subject: 'Math', pageCount: 9,
  pages: [{ pageNum: 6, type: 'worksheet', content: { questions: [{ num: 1, question: '2 + 3 = ?', answer: '5' }] } }] }

describe('F: answer key header', () => {
  it('says "Page 6" for a single source page', () => {
    const svg = answerKeySvg(plan, { pageNum: 9, type: 'answer_key', sourcePageNums: [6] })
    expect(svg).toContain('Answer Key (Page 6)')
    expect(svg).not.toContain('Pages 6')
  })
})

describe('F: number bank', () => {
  const page = { pageNum: 3, type: 'worksheet', content: { title: 'Complete Number Bonds', questions: [
    { num: 1, question: '___ acorns plus 6 acorns equals 10.', answer: '4' }, { num: 2, question: '3 acorns plus ___ acorns equals 10.', answer: '7' },
  ] } }

  it('labels an all-number bank "Number Bank" and says "numbers"', () => {
    const out = fillBlankPageSvg(plan, page, { wordBank: ['4', '7'] })
    expect(out.svg).toContain('Number Bank')
    expect(out.svg).not.toContain('Word Bank')
    expect(out.svg).toMatch(/Use the numbers in the number bank/)
  })

  it('keeps "Word Bank" for words', () => {
    const out = fillBlankPageSvg(plan, page, { wordBank: ['four', 'seven'] })
    expect(out.svg).toContain('Word Bank')
  })
})

describe('F: multiple-choice answer letters', () => {
  const mc = (qs) => normalizeHybridPage({ pageNum: 4, title: 'Acorn Totals', layout: 'multiple_choice', questions: qs })

  it('spreads the correct option when every answer has the same letter', () => {
    const n = mc([
      { num: 1, question: '3 + 4 = ?', options: ['7', '5', '8', '6'], answer: 'A' },
      { num: 2, question: '2 + 5 = ?', options: ['7', '6', '8', '9'], answer: 'A' },
      { num: 3, question: '6 + 1 = ?', options: ['7', '5', '6', '8'], answer: 'A' },
      { num: 4, question: '4 + 3 = ?', options: ['7', '6', '8', '5'], answer: 'A' },
    ])
    const letters = n.spec.questions.map(q => q.answer)
    expect(new Set(letters).size).toBeGreaterThan(1)
    // Every answer letter still points at the right value.
    for (const q of n.spec.questions) expect(q.options['ABCD'.indexOf(q.answer)]).toBe('7')
  })

  it('leaves mixed letters and "all of the above" options alone', () => {
    const mixed = mc([
      { num: 1, question: '3 + 4 = ?', options: ['5', '7', '8'], answer: 'B' },
      { num: 2, question: '2 + 5 = ?', options: ['7', '6', '8'], answer: 'A' },
      { num: 3, question: '6 + 1 = ?', options: ['5', '6', '7'], answer: 'C' },
    ])
    expect(mixed.spec.questions.map(q => q.answer)).toEqual(['B', 'A', 'C'])
    const aota = mc([
      { num: 1, question: 'Which is a fruit?', options: ['apple', 'rock', 'All of the above'], answer: 'A' },
      { num: 2, question: 'Which is red?', options: ['cherry', 'sky', 'grass'], answer: 'A' },
      { num: 3, question: 'Which can fly?', options: ['bird', 'fish', 'worm'], answer: 'A' },
    ])
    expect(aota.spec.questions.map(q => q.answer)).toEqual(['A', 'A', 'A'])
  })
})

describe('F: template page header title', () => {
  it('fits a long title on one line instead of cutting it at the first wrap', async () => {
    const { headerTitle } = await import('../src/lib/svg-templates.js')
    const short = headerTitle('Acorn Counting')
    expect(short).toEqual({ title: 'Acorn Counting', size: 34 })
    const mid = headerTitle('Holiday Sales Bar Graphs Worksheets | Grade 3 Data')
    expect(mid.title).toBe('Holiday Sales Bar Graphs Worksheets | Grade 3 Data')
    expect(mid.size).toBeLessThan(34)
    const long = headerTitle('Holiday Sales Bar Graphs and Picture Graphs | Grade 3 Data Analysis Practice Pack for Centers')
    expect(long.title).toBe('Holiday Sales Bar Graphs and Picture Graphs')
    const huge = headerTitle('Winter Holiday Sales Bar Graphs and Picture Graphs Worksheets for Third Grade Data Analysis')
    expect(huge.title).toMatch(/…$/)
  })
})
