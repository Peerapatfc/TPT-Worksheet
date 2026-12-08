import { describe, it, expect } from 'vitest'
import { slugify } from '../src/lib/slugify.js'

describe('slugify', () => {
  it('lowercases and hyphenates', () => {
    expect(slugify('Fractions Grade 3')).toBe('fractions-grade-3')
  })

  it('collapses runs of non-alphanumerics into a single hyphen', () => {
    expect(slugify('A & B  --  C!!!D')).toBe('a-b-c-d')
  })

  it('trims leading and trailing hyphens', () => {
    expect(slugify('  !Hello World!  ')).toBe('hello-world')
  })

  it('respects an optional max length', () => {
    const long = 'a'.repeat(80)
    expect(slugify(long, 50)).toHaveLength(50)
  })

  it('does not truncate when no max length is given', () => {
    const long = 'a'.repeat(80)
    expect(slugify(long)).toHaveLength(80)
  })

  it('handles all-symbol input', () => {
    expect(slugify('@#$%')).toBe('')
  })

  it('returns an empty string for empty input', () => {
    expect(slugify('')).toBe('')
  })

  it('keeps digits and leaves an already-clean slug unchanged', () => {
    expect(slugify('2nd-grade-math-101')).toBe('2nd-grade-math-101')
  })

  it('treats underscores and punctuation as separators', () => {
    expect(slugify("Mother's_Day: Cards")).toBe('mother-s-day-cards')
  })

  it('drops non-ASCII letters, treating them as separators', () => {
    expect(slugify('Café Menu')).toBe('caf-menu')
    expect(slugify('ภาษาไทย')).toBe('')
  })

  it('ignores a max length of 0 (falsy) and returns the full slug', () => {
    expect(slugify('abc def', 0)).toBe('abc-def')
  })

  it('applies max length after slugifying, not before', () => {
    expect(slugify('  Hello   World  ', 5)).toBe('hello')
  })
})
