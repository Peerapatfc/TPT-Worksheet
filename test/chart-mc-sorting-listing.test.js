// Defects from the 2026-11-30 "Holiday Sales Bar Graphs" set (run 46365794386):
// a chart page whose MC question printed no options while the key said "D", a
// sorting page whose "More than 50 sold" rule had no data on the page, and a
// listing that kept "19 printable pages: 12 no‑prep worksheets" (U+2011 hyphens)
// for an 18-page, 11-worksheet set and claimed page types the set lacks.
import { describe, it, expect } from 'vitest'
import { normalizeHybridPage, validateHybridPage, questionsFallback } from '../src/steps/hybrid-content.js'
import { validateSchema } from '../src/steps/generate-content.js'
import { syncListingCounts, sanitizeListingClaims } from '../src/steps/brainstorm.js'

const chart = { type: 'bar', title: 'Holiday Store Sales', categories: [{ label: 'Toys', value: 12 }, { label: 'Games', value: 9 }, { label: 'Books', value: 15 }, { label: 'Clothes', value: 7 }, { label: 'Candies', value: 10 }] }
const opts4 = (...o) => o
const chartRaw = (questions) => ({ pageNum: 10, title: 'Sales Comparison', layout: 'chart', chart, questions })
const issuesOf = (raw) => validateHybridPage(normalizeHybridPage(raw))

describe('chart page: multiple-choice questions (no options are printed)', () => {
  it('turns a letter answer into its option text when the stem stands alone', () => {
    const n = normalizeHybridPage(chartRaw([
      { num: 1, question: 'Which category sold the fewest items?', options: opts4('Toys', 'Games', 'Clothes', 'Books'), answer: 'C' },
      { num: 2, question: 'How many more Books were sold than Clothes?', options: opts4('6', '8', '10'), answer: 'B' },
      { num: 3, question: 'If Toys and Games are combined, how many items were sold?', options: opts4('21', '19'), answer: 'A' },
    ]))
    expect(n.questions.map(q => q.answer)).toEqual(['Clothes', '8', '21'])
    expect(n.questions.every(q => !q.options)).toBe(true)
    expect(n.repairs.join(' ')).toMatch(/option text/)
    expect(validateHybridPage(n)).toEqual([])
  })

  it('rejects "Which statement is true?" on a chart page (its options are never printed)', () => {
    const issues = issuesOf(chartRaw([
      { num: 1, question: 'Which category sold the fewest items?', answer: 'Clothes' },
      { num: 2, question: 'How many more Books were sold than Clothes?', answer: '8' },
      { num: 3, question: 'If Toys and Games are combined, how many items were sold?', answer: '21' },
      { num: 4, question: 'Which statement is true?', options: opts4('Toys sold the most', 'Games sold 10', 'Books sold 12', 'Books sold more than Toys'), answer: 'D' },
    ]))
    expect(issues.some(i => /q4/.test(i) && /options/i.test(i))).toBe(true)
  })

  it('rejects a bare letter answer on a chart page (the key would print "D" for nothing)', () => {
    const issues = issuesOf(chartRaw([
      { num: 1, question: 'Which category sold the fewest items?', answer: 'Clothes' },
      { num: 2, question: 'How many more Books were sold than Clothes?', answer: '8' },
      { num: 3, question: 'Which category sold the most items?', answer: 'D' },
    ]))
    expect(issues.some(i => /q3/.test(i) && /letter/i.test(i))).toBe(true)
  })

  it('rejects "Which of the following" on a questions page, but allows a real letter question', () => {
    const base = [
      { num: 1, question: 'What is 7 + 5?', answer: '12' },
      { num: 2, question: 'What is 9 - 4?', answer: '5' },
    ]
    const bad = issuesOf({ layout: 'questions', questions: [...base, { num: 3, question: 'Which of the following is an even number?', answer: 'B' }] })
    expect(bad.some(i => /q3/.test(i))).toBe(true)
    const ok = issuesOf({ layout: 'questions', questions: [...base, { num: 3, question: 'What letter does the word "apple" start with?', answer: 'A' }] })
    expect(ok).toEqual([])
  })

  it('questionsFallback never builds a page from a choice-only stem', () => {
    const attempt = normalizeHybridPage({
      layout: 'multiple_choice',
      questions: [
        { question: 'What is 7 + 5?', options: ['12', '13'], answer: 'A' },
        { question: 'What is 9 - 4?', options: ['5', '6'], answer: 'A' },
        { question: 'What is 3 + 3?', options: ['6', '7'], answer: 'A' },
        { question: 'Which statement is true?', options: ['2 > 3', '5 > 1'], answer: 'B' },
      ],
    })
    const fb = questionsFallback([attempt], {})
    expect(fb).not.toBeNull()
    expect(fb.questions.map(q => q.question)).not.toContain('Which statement is true?')
  })

  it('legacy validateSchema rejects a letter answer / choice stem on a chart page', () => {
    const qs = [
      { num: 1, question: 'Which category sold the fewest items?', answer: 'Clothes' },
      { num: 2, question: 'How many more Books were sold than Clothes?', answer: '8' },
      { num: 3, question: 'If Toys and Games are combined, how many items were sold?', answer: '21' },
      { num: 4, question: 'Which statement is true?', answer: 'D' },
    ]
    const issues = validateSchema({ pages: [{ pageNum: 10, chart, questions: qs }] }, [{ pageNum: 10 }])
    expect(issues.some(i => /page 10 q4/.test(i))).toBe(true)
  })
})

describe('sorting page: the sort rule must be answerable from the page', () => {
  const sortRaw = (categories, items) => ({ layout: 'sorting', categories, sortItems: items })

  it('rejects numeric-threshold categories when the items print no numbers (real p5)', () => {
    const issues = issuesOf(sortRaw(['More than 50 sold', '50 or fewer sold'], [
      { word: 'Toy trains', category: 'More than 50 sold' },
      { word: 'Snow globes', category: 'More than 50 sold' },
      { word: 'Candy canes', category: '50 or fewer sold' },
      { word: 'Holiday mugs', category: '50 or fewer sold' },
    ]))
    expect(issues.some(i => /number/i.test(i) && /More than 50 sold/.test(i))).toBe(true)
  })

  it('accepts the same rule when every item carries its value', () => {
    const issues = issuesOf(sortRaw(['More than 50 sold', '50 or fewer sold'], [
      { word: 'Toy trains: 62', category: 'More than 50 sold' },
      { word: 'Snow globes: 75', category: 'More than 50 sold' },
      { word: 'Candy canes: 40', category: '50 or fewer sold' },
      { word: 'Holiday mugs: 18', category: '50 or fewer sold' },
    ]))
    expect(issues.filter(i => /number/i.test(i))).toEqual([])
  })

  it('leaves intrinsic-knowledge and number sorts alone', () => {
    expect(issuesOf(sortRaw(['Living', 'Nonliving'], [
      { word: 'Dog', category: 'Living' }, { word: 'Tree', category: 'Living' },
      { word: 'Rock', category: 'Nonliving' }, { word: 'Chair', category: 'Nonliving' },
    ])).filter(i => /number/i.test(i))).toEqual([])
    expect(issuesOf(sortRaw(['Greater than 10', '10 or less'], [
      { word: '12', category: 'Greater than 10' }, { word: '7 + 8', category: 'Greater than 10' },
      { word: '3', category: '10 or less' }, { word: '10', category: '10 or less' },
    ])).filter(i => /number/i.test(i))).toEqual([])
  })
})

describe('listing counts and claims (real 2026-11-30 description)', () => {
  const REAL = 'This bundle includes 19 printable pages: 12 no‑prep worksheets and 6 answer‑key pages, all ready for immediate use.'
  const plan = (description, layouts = ['chart', 'fill_blank', 'matching', 'sorting']) => ({
    pages: [
      { pageNum: 1, type: 'cover' },
      ...Array.from({ length: 11 }, (_, i) => ({ pageNum: i + 2, type: 'worksheet', filename: `page-${i + 2}`, content: { layout: layouts[i % layouts.length], title: 'Bar Graph' } })),
      ...Array.from({ length: 6 }, (_, i) => ({ pageNum: i + 13, type: 'answer_key' })),
    ],
    educationStandards: { framework: 'CCSS', codes: ['4.MD.A.2'] },
    tptListing: { description, keywords: [] },
  })

  it('syncs total, worksheet and answer-key counts despite adjectives and U+2011 hyphens', () => {
    const p = syncListingCounts(plan(REAL))
    expect(p.tptListing.description).toBe('This bundle includes 18 printable pages: 11 no-prep worksheets and 6 answer-key pages, all ready for immediate use.')
    const q = syncListingCounts(plan('You get 20 pages: 9 worksheets and 4 answer key pages.'))
    expect(q.tptListing.description).toBe('You get 18 pages: 11 worksheets and 6 answer key pages.')
  })

  it('leaves "N worksheet pages" as the worksheet count, not the total', () => {
    const p = syncListingCounts(plan('Includes 9 worksheet pages and 3 printable answer keys.'))
    expect(p.tptListing.description).toBe('Includes 11 worksheet pages and 6 printable answer keys.')
  })

  it('drops a sentence that claims labeling / table-to-graph pages the set lacks', () => {
    const p = plan('Print and go. Use the bar‑graph interpretation, matching, sorting, labeling, table‑to‑graph creation and picture‑graph pages to deepen understanding. Answer key included.')
    const removed = sanitizeListingClaims(p)
    expect(p.tptListing.description).toBe('Print and go. Answer key included.')
    expect(removed.join(' ')).toMatch(/labeling|graph creation/)
  })

  it('keeps a labeling claim when a labeling page exists', () => {
    const p = plan('Includes labeling practice. Answer key included.', ['labeling', 'chart'])
    sanitizeListingClaims(p)
    expect(p.tptListing.description).toBe('Includes labeling practice. Answer key included.')
  })
})
