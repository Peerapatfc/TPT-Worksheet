// Worksheet-quality fixes from the review of the "Fraction Equivalence Worksheets"
// set (hybrid-only run): equivalent MC distractors, vocab-only instructions on
// math pages, answer boxes on shade items, the chart key/frame, listing
// over-claims and missing review notes for fallbacks.
import { describe, it, expect, beforeEach } from 'vitest'
import { validateLayoutSpec, numericValue } from '../src/lib/layout/specs.js'
import { normalizeHybridPage, validateHybridPage } from '../src/steps/hybrid-content.js'
import { renderLayout } from '../src/lib/layout/index.js'
import { NBSP } from '../src/lib/layout/measure.js'

describe('multiple choice: distractor equal to the answer', () => {
  const mc = (question, options, answer) => ({ questions: [{ num: 1, question, options, answer }] })

  it('parses fractions, mixed numbers, decimals and integers', () => {
    expect(numericValue('2/4')).toBe(0.5)
    expect(numericValue(' 3 / 6 ')).toBe(0.5)
    expect(numericValue('1 1/2')).toBe(1.5)
    expect(numericValue('0.5')).toBe(0.5)
    expect(numericValue('.5')).toBe(0.5)
    expect(numericValue('4')).toBe(4)
    expect(numericValue('-2')).toBe(-2)
    expect(numericValue('1/0')).toBeNull()
    expect(numericValue('Mars')).toBeNull()
    expect(numericValue('2/4 of a pizza')).toBeNull()
  })

  it('rejects a question with two options equal to 1/2', () => {
    const errs = validateLayoutSpec('multiple_choice', mc('Which fraction equals 1/2?', ['2/4', '1/3', '3/6', '2/3'], 'A'))
    expect(errs.join(' | ')).toMatch(/questions\[0\].*"3\/6".*equal to the answer "2\/4"/)
  })

  it('rejects a decimal or mixed-number distractor equal to the answer', () => {
    expect(validateLayoutSpec('multiple_choice', mc('Which is the same as 3/2?', ['1 1/2', '1.5', '2'], 'A')).join()).toMatch(/equal to the answer/)
    expect(validateLayoutSpec('multiple_choice', mc('Which equals 2?', ['4/2', '2', '3'], 'B')).join()).toMatch(/equal to the answer/)
  })

  it('keeps distractors that are equal to each other but not to the answer', () => {
    expect(validateLayoutSpec('multiple_choice', mc('Which fraction is NOT equal to 1/2?', ['2/4', '3/6', '1/3'], 'C'))).toEqual([])
  })

  it('keeps form questions where an equal value in another form is a fair distractor', () => {
    expect(validateLayoutSpec('multiple_choice', mc('What is 4/8 in simplest form?', ['1/2', '2/4', '4/8'], 'A'))).toEqual([])
    expect(validateLayoutSpec('multiple_choice', mc('Write 3/2 as a mixed number.', ['1 1/2', '3/2', '2 1/2'], 'A'))).toEqual([])
  })

  it('keeps ordinary non-numeric questions valid', () => {
    expect(validateLayoutSpec('multiple_choice', mc('Which planet has rings?', ['Saturn', 'Mars'], 'A'))).toEqual([])
  })

  it('fails the hybrid page so the existing retry re-asks Groq', () => {
    const raw = {
      pageNum: 6, layout: 'multiple_choice', title: 'Fraction Equivalence Multiple Choice',
      questions: [
        { question: 'Which fraction equals 1/2?', options: ['2/4', '1/3', '3/6', '2/3'], answer: 'A' },
        { question: 'Which fraction equals 1/3?', options: ['2/6', '1/4', '2/5'], answer: 'A' },
        { question: 'Which fraction equals 3/4?', options: ['6/8', '3/8', '4/6'], answer: 'A' },
        { question: 'Which fraction equals 2/5?', options: ['4/10', '2/10', '5/2'], answer: 'A' },
      ],
    }
    const issues = validateHybridPage(normalizeHybridPage(raw))
    expect(issues.join(' | ')).toMatch(/equal to the answer/)
  })
})

describe('matching / sorting instructions follow the page content', () => {
  const svgText = (svg) => [...svg.matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map(m => m[1]).join(' ').replace(new RegExp(NBSP, 'g'), ' ')
  const mathPlan = { setTitle: 'Fraction Equivalence Worksheets', gradeLevel: 'Grade 4', subject: 'Math', themeColor: '#1B4F8A', pageCount: 25 }
  const pg = (pageNum, title) => ({ pageNum, type: 'worksheet', filename: title.toLowerCase().replace(/\W+/g, '-'), content: { title } })
  const pairs = { pairs: [{ term: '1/2', match: '2/4' }, { term: '1/3', match: '2/6' }, { term: '3/4', match: '6/8' }, { term: '2/5', match: '4/10' }] }
  const sort = { categories: ['Less than 1/2', 'More than 1/2'], items: [{ word: '1/3', category: 'Less than 1/2' }, { word: '1/4', category: 'Less than 1/2' }, { word: '3/4', category: 'More than 1/2' }, { word: '5/6', category: 'More than 1/2' }] }

  it('a math matching page gets the neutral instruction, not word/meaning', () => {
    const text = svgText(renderLayout('matching', mathPlan, pg(3, 'Equivalent Fraction Matching'), pairs).svg)
    expect(text).toContain('Match each item on the left to its partner on the right.')
    expect(text).not.toMatch(/\bword\b|meaning/i)
  })

  it('a vocabulary matching page keeps the word/meaning wording', () => {
    const text = svgText(renderLayout('matching', mathPlan, pg(3, 'Fraction Vocabulary Words'), pairs).svg)
    expect(text).toContain('Draw a line from each word to its meaning.')
  })

  it('a math sorting page sorts items into groups, not words', () => {
    const text = svgText(renderLayout('sorting', mathPlan, pg(5, 'Comparing Fractions Sorting'), sort).svg)
    expect(text).toContain('Sort each item into the correct group.')
    expect(text).toContain('Items to Sort')
    expect(text).not.toMatch(/\bwords?\b/i)
  })

  it('a word-family sorting page keeps the word wording', () => {
    const text = svgText(renderLayout('sorting', mathPlan, pg(5, 'Sort the Word Families'), sort).svg)
    expect(text).toContain('Read each word in the box.')
    expect(text).toContain('Words to Sort')
  })

  it('a page-provided instruction wins', () => {
    const text = svgText(renderLayout('matching', mathPlan, pg(3, 'Equivalent Fraction Matching'), { ...pairs, instruction: 'Match each fraction to an equivalent fraction.' }).svg)
    expect(text).toContain('Match each fraction to an equivalent fraction.')
  })
})

describe('shapes: no answer box on shade items', () => {
  const plan = { setTitle: 'Fraction Equivalence Worksheets', gradeLevel: 'Grade 4', subject: 'Math', themeColor: '#1B4F8A', pageCount: 25 }
  const pg = { pageNum: 9, type: 'worksheet', filename: 'shade-and-simplify-fractions', content: { title: 'Shade and Simplify Fractions' } }
  const shade = (parts, shaded) => ({ kind: 'fraction', shape: 'bar', parts, shaded, ask: 'shade' })
  const name = (parts, shaded) => ({ kind: 'fraction', shape: 'circle', parts, shaded, ask: 'name' })
  const answers = (out) => out.boxes.filter(b => b.kind === 'answer')

  it('draws an answer box only for the items that are not shaded', () => {
    const out = renderLayout('shapes', plan, pg, { items: [shade(4, 2), name(6, 3), shade(8, 6), name(3, 1)] })
    expect(answers(out)).toHaveLength(2)
  })

  it('an all-shade page has no answer boxes and does not mention a box', () => {
    const out = renderLayout('shapes', plan, pg, { items: [shade(4, 2), shade(6, 3), shade(8, 6)] })
    expect(answers(out)).toHaveLength(0)
    const text = [...out.svg.matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map(m => m[1]).join(' ')
    expect(text).not.toMatch(/\bbox\b/)
  })
})
