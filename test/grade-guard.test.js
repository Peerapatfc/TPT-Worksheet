// 2026-11-29 K set: an even/odd sorting page (a Grade 2 concept) in a Kindergarten set.
import { describe, it, expect } from 'vitest'
import { normalizeHybridPage, validateHybridPage } from '../src/steps/hybrid-content.js'
import { aboveGradeConcepts, gradeIndex } from '../src/lib/grade-guard.js'
import { validate as validatePlan } from '../src/steps/brainstorm.js'

const kPlan = { setTitle: 'Acorn Counting and Number Bonds Worksheets', gradeLevel: 'Kindergarten', subject: 'Math' }
const issuesOf = (raw, plan = null) => validateHybridPage(normalizeHybridPage(raw), { plan })

describe('C: concepts above the set grade', () => {
  it('parses grade labels', () => {
    expect(gradeIndex('Kindergarten')).toBe(0)
    expect(gradeIndex('K')).toBe(0)
    expect(gradeIndex('Grade 2')).toBe(2)
    expect(gradeIndex('Grades 2–3')).toBe(2)
    expect(gradeIndex('3rd Grade')).toBe(3)
    expect(gradeIndex('')).toBeNull()
  })

  it('finds even/odd and multiplication in K, not in Grade 3', () => {
    expect(aboveGradeConcepts('Kindergarten', 'Sort Even and Odd').map(c => c.concept)).toEqual(['even and odd numbers'])
    expect(aboveGradeConcepts('Kindergarten', 'Multiplication facts with acorns').map(c => c.concept)).toEqual(['multiplication and division'])
    expect(aboveGradeConcepts('Grade 3', 'Sort even and odd numbers; multiplication facts')).toEqual([])
  })

  it('does not trip on ordinary words', () => {
    expect(aboveGradeConcepts('Kindergarten', 'Even a small squirrel can carry an acorn. Count the odd one out?')).toEqual([])
    expect(aboveGradeConcepts('Kindergarten', 'Count to 10 and add within 10 with acorns')).toEqual([])
    expect(aboveGradeConcepts('Grade 1', 'Make number bonds to 10')).toEqual([])
  })

  it('rejects the 11-29 even/odd sorting page in a K set', () => {
    const issues = issuesOf({ pageNum: 6, title: 'Sort Even and Odd', layout: 'sorting', categories: ['Even', 'Odd'], sortItems: [
      { word: '5 acorns', category: 'Odd' }, { word: '2 acorns', category: 'Even' }, { word: '6 acorns', category: 'Even' },
      { word: '4 acorns', category: 'Even' }, { word: '3 acorns', category: 'Odd' }, { word: '1 acorn', category: 'Odd' },
    ] }, kPlan)
    expect(issues.some(i => /even and odd/.test(i) && /Grade 2/.test(i) && /Kindergarten/.test(i))).toBe(true)
  })

  it('brainstorm validate rejects a K plan with an even/odd page', () => {
    const plan = {
      setTitle: 'Acorn Counting', gradeLevel: 'Kindergarten',
      pages: [
        { pageNum: 1, type: 'cover', filename: 'cover', imagePrompt: 'cover' },
        { pageNum: 2, type: 'worksheet', filename: 'sort-even-and-odd', imagePrompt: 'Sort acorn numbers into even and odd columns.' },
        { pageNum: 3, type: 'answer_key', filename: 'answer-key', imagePrompt: '' },
      ],
    }
    expect(() => validatePlan(plan, 30, 'free')).toThrow(/even and odd numbers.*Grade 2/)
  })
})
