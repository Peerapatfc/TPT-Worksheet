import { describe, it, expect, beforeEach, vi } from 'vitest'
import { normalizeHybridPage, hybridPageContent, applyHybridCorrections, validateHybridPage } from '../src/steps/hybrid-content.js'
import { averageIssues } from '../src/lib/average-check.js'
import { reviewNotes, resetReviewNotes } from '../src/lib/review-notes.js'

const plan = { setTitle: 'Winter Weather Data Graphing', gradeLevel: 'Grade 3', subject: 'Math', packageType: 'small', themeColor: '#2E7D32', pageCount: 12 }
const opts = { packageType: 'small', plan, page: { pageNum: 9, type: 'worksheet', filename: 'x', title: 'T' } }
const make = (sentences, wordBank) => {
  const r = { pageNum: 9, title: 'Weather Fill In', layout: 'fill_blank', wordBank, sentences: sentences.map(([sentence, answer], i) => ({ num: i + 1, sentence, answer })) }
  return hybridPageContent(r, normalizeHybridPage(r))
}
const fix = (n, a) => [{ pageNum: 9, questionNum: n, correctedAnswer: a, reason: 'avg 70/4 = 17.5 → 18' }]

describe('recheck correction missing from a fill_blank word bank', () => {
  beforeEach(() => { resetReviewNotes(); vi.spyOn(console, 'log').mockImplementation(() => {}) })

  const sentences = [
    ['The lowest temperature was ___ degrees.', '12'],
    ['The next lowest was ___ degrees.', '13'],
    ['The highest temperature was ___ degrees.', '25'],
    ['The average temperature was ___ degrees.', '20'],
    ['Snow fell for ___ days.', '5'],
  ]

  it('swaps the wrong bank entry for the verified answer; the answer key follows', () => {
    const c = make(sentences, ['12', '13', '20', '25', '5'])
    const out = applyHybridCorrections(9, c, fix(4, '18'), opts)
    expect(out.questions[3].answer).toBe('18')
    expect(out.spec.wordBank).toContain('18')
    expect(out.spec.wordBank).not.toContain('20')
    expect(out.questions.every(q => out.spec.wordBank.includes(q.answer))).toBe(true)
    expect(validateHybridPage({ layout: 'fill_blank', spec: out.spec, questions: out.questions, repairs: [] }, opts)).toEqual([])
    expect(reviewNotes().some(n => n.kind === 'answer_corrected' && /word bank/.test(n.message ?? n.text ?? JSON.stringify(n)))).toBe(true)
  })

  it('adds the answer instead when the old answer is still needed by another blank', () => {
    const c = make([...sentences.slice(0, 3), ['The average temperature was ___ degrees.', '20'], ['Another day was ___ degrees.', '20']], ['12', '13', '20', '25'])
    const out = applyHybridCorrections(9, c, fix(4, '18'), opts)
    expect(out.questions[3].answer).toBe('18')
    expect(out.questions[4].answer).toBe('20')
    expect(out.spec.wordBank).toEqual(expect.arrayContaining(['18', '20']))
    expect(out.questions.every(q => out.spec.wordBank.includes(q.answer))).toBe(true)
  })

  it('an answer already in the bank is still applied as before', () => {
    const c = make(sentences, ['12', '13', '20', '25', '5'])
    const out = applyHybridCorrections(9, c, fix(4, '25'), opts)
    expect(out.questions[3].answer).toBe('25')
    expect(out.spec.wordBank).toContain('20')
  })
})

describe('average questions must be whole numbers', () => {
  it('rejects data 12,13,20,25 (average 17.5), accepts 10,20,30,40 (25)', () => {
    const q = (d) => [{ num: 1, question: `The average of ${d} is ___.`, answer: '20' }]
    expect(averageIssues('fill_blank', {}, q('12, 13, 20 and 25'))[0]).toMatch(/whole number/)
    expect(averageIssues('fill_blank', {}, q('10, 20, 30 and 40'))).toEqual([])
  })
  it('reads data from the sentence, and skips when it cannot read data', () => {
    const bad = [{ num: 1, question: 'The average of 12, 13, 20 and 25 is ___.', answer: '18' }]
    expect(averageIssues('fill_blank', {}, bad)).toHaveLength(1)
    const ok = [{ num: 1, question: 'The mean of 10, 20 and 30 is ___.', answer: '20' }]
    expect(averageIssues('fill_blank', {}, ok)).toEqual([])
    const unknown = [{ num: 1, question: 'The average was ___ degrees.', answer: 'x' }]
    expect(averageIssues('fill_blank', {}, unknown)).toEqual([])
  })
  it('checks a table_fill question against its single numeric column', () => {
    const table = { columns: ['Day', 'Temp'], rows: [['Mon', '12'], ['Tue', '13'], ['Wed', '20'], ['Thu', { answer: '25' }]], questions: [{ num: 1, question: 'What is the average temperature?', answer: '18' }] }
    expect(averageIssues('table_fill', table)).toHaveLength(1)
    table.rows[0][1] = '10'; table.rows[1][1] = '20'; table.rows[2][1] = '30'; table.rows[3][1] = { answer: '40' }
    expect(averageIssues('table_fill', table)).toEqual([])
  })
})
