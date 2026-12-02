import { describe, it, expect } from 'vitest'
import { sortingRuleIssues } from '../src/steps/hybrid-content.js'
import { shapeSides, sideHeading } from '../src/lib/shape-sides.js'
import { hybridOnlyAttempts } from '../src/lib/hybrid-only.js'

const cats = ['3 sides', '4 sides', '5+ sides']
const sort = (items) => ({ categories: cats, items: items.map(([word, category]) => ({ word, category })) })

describe('shape side counts', () => {
  it('reads side counts from shape names', () => {
    expect(shapeSides('equilateral triangle')).toBe(3)
    expect(shapeSides('Right Triangle')).toBe(3)
    expect(shapeSides('squares')).toBe(4)
    expect(shapeSides('hexagon')).toBe(6)
    expect(shapeSides('circle')).toBe(0)
    expect(shapeSides('Toy trains')).toBeNull()
  })
  it('parses side-count headings', () => {
    expect(sideHeading('5+ sides')(6)).toBe(true)
    expect(sideHeading('5+ sides')(4)).toBe(false)
    expect(sideHeading('more than 4 sides')(4)).toBe(false)
    expect(sideHeading('fewer than 4 sides')(3)).toBe(true)
    expect(sideHeading('no sides')(0)).toBe(true)
    expect(sideHeading('Living')).toBeNull()
  })
})

describe('sorting rule on shape pages', () => {
  it('accepts the page-6 shape-sides sort', () => {
    expect(sortingRuleIssues(sort([
      ['triangle', '3 sides'], ['equilateral triangle', '3 sides'], ['right triangle', '3 sides'],
      ['square', '4 sides'], ['rectangle', '4 sides'], ['pentagon', '5+ sides'], ['hexagon', '5+ sides'],
    ]))).toEqual([])
  })
  it('rejects a mis-sorted shape and names it', () => {
    const out = sortingRuleIssues(sort([['triangle', '3 sides'], ['square', '3 sides'], ['hexagon', '5+ sides']]))
    expect(out).toHaveLength(1)
    expect(out[0]).toMatch(/"square" \(4 sides\) is under "3 sides"/)
    expect(out[0]).not.toMatch(/"triangle"/)
  })
  it('still rejects value-less numeric headings', () => {
    const out = sortingRuleIssues({ categories: ['More than 50 sold', '50 or fewer'], items: [{ word: 'Toy trains', category: 'More than 50 sold' }, { word: 'Kites', category: '50 or fewer' }] })
    expect(out[0]).toMatch(/print no number/)
  })
  it('still rejects non-shape items next to shapes', () => {
    expect(sortingRuleIssues(sort([['square', '4 sides'], ['Toy trains', '5+ sides']]))[0]).toMatch(/"Toy trains"/)
  })
})

describe('degradation ladder', () => {
  it('legacy page whose questions all reference the picture is not printed as questions', () => {
    const page = { pageNum: 6, filename: 'Worksheet05', content: { imageSpec: 'A picture', questions: Array.from({ length: 6 }, (_, i) => ({ num: i + 1, question: `Look at the picture. Q${i + 1}?`, answer: 'x' })) } }
    const attempts = hybridOnlyAttempts({ title: 't' }, page, {})
    expect(attempts.every(a => a.layout !== 'questions' && a.layout !== 'fill_blank')).toBe(true)
    expect(attempts[0].layout).toBe('activity_art')
    expect(attempts[0].content.questions).toEqual([])
    expect(attempts[0].notes[0][1]).toMatch(/does not draw/)
  })
})
