// Worksheet-quality fixes from the review of the "Fraction Equivalence Worksheets"
// set (hybrid-only run): equivalent MC distractors, vocab-only instructions on
// math pages, answer boxes on shade items, the chart key/frame, listing
// over-claims and missing review notes for fallbacks.
import { describe, it, expect, beforeEach } from 'vitest'
import { validateLayoutSpec, numericValue } from '../src/lib/layout/specs.js'
import { normalizeHybridPage, validateHybridPage } from '../src/steps/hybrid-content.js'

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
