// 2026-11-29 K set: matching options said "picture of 3 acorns" with no picture on the page.
import { describe, it, expect } from 'vitest'
import { normalizeHybridPage, validateHybridPage } from '../src/steps/hybrid-content.js'

const issuesOf = (raw, plan = null) => validateHybridPage(normalizeHybridPage(raw), { plan })

describe('B: options that refer to a picture the page does not draw', () => {
  const pairs = (matches) => ({ pageNum: 5, title: 'Acorn Subtraction Matching', layout: 'matching', pairs: [
    { term: '8 - 3 = ?', match: matches[0] }, { term: '7 - 4 = ?', match: matches[1] },
    { term: '6 - 2 = ?', match: matches[2] }, { term: '9 - 7 = ?', match: matches[3] },
  ] })

  it('rejects "picture of 3 acorns" matches (11-29 p5)', () => {
    const issues = issuesOf(pairs(['picture of 5 acorns', 'picture of 3 acorns', 'picture of 4 acorns', 'picture of 2 acorns']))
    expect(issues.some(i => /picture/.test(i) && /numeral|number|words/.test(i))).toBe(true)
  })

  it('accepts numerals and words', () => {
    const issues = issuesOf(pairs(['5', 'three', '4 acorns', 'two acorns']))
    expect(issues.filter(i => /picture/.test(i))).toEqual([])
  })

  it('rejects an image-of option on a multiple-choice page', () => {
    const issues = issuesOf({ pageNum: 4, title: 'Acorn Totals', layout: 'multiple_choice', questions: [
      { num: 1, question: '3 acorns + 4 acorns = ?', options: ['an image of 7 acorns', '5', '8'], answer: 'A' },
      { num: 2, question: '2 acorns + 5 acorns = ?', options: ['6', '7', '9'], answer: 'B' },
      { num: 3, question: '6 acorns + 1 acorn = ?', options: ['7', '5', '6'], answer: 'A' },
    ] })
    expect(issues.some(i => /q1 option/.test(i) && /picture/.test(i))).toBe(true)
  })
})
