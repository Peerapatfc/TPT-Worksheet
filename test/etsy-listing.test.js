import { describe, it, expect } from 'vitest'
import {
  buildEtsyTitle,
  buildEtsyTags,
  buildEtsyListingText,
  ETSY_TITLE_MAX,
  ETSY_TAG_MAX,
  ETSY_TAG_COUNT,
} from '../src/lib/etsy-listing.js'

const plan = {
  gradeLevel: 'Grade 3',
  pageCount: 12,
  tptListing: {
    title: 'Fractions Worksheets | Grade 3 | No Prep Printable',
    description: 'Practice fractions with fun pages.',
    keywords: ['fractions', 'Grade 3 math', 'fraction worksheet', 'a keyword that is far too long for etsy'],
    subjectAreas: ['Arithmetic'],
    tags: ['Worksheets'],
    suggestedPrice: 3,
  },
}

describe('buildEtsyTitle', () => {
  it('keeps topic and grade and adds search terms within 140 chars', () => {
    const t = buildEtsyTitle(plan.tptListing.title)
    expect(t.startsWith('Fractions Worksheets | Grade 3 | Printable Worksheets')).toBe(true)
    expect(t.length).toBeLessThanOrEqual(ETSY_TITLE_MAX)
  })

  it('never exceeds the limit for a very long topic', () => {
    const t = buildEtsyTitle(`${'Long Topic '.repeat(20)}| Grade 3 | x`)
    expect(t.length).toBeLessThanOrEqual(ETSY_TITLE_MAX)
  })

  it('handles a title without separators', () => {
    expect(buildEtsyTitle('Plain Title')).toMatch(/^Plain Title/)
  })
})

describe('buildEtsyTags', () => {
  it('returns at most 13 unique tags, each ≤ 20 chars', () => {
    const tags = buildEtsyTags(plan)
    expect(tags.length).toBeLessThanOrEqual(ETSY_TAG_COUNT)
    expect(new Set(tags).size).toBe(tags.length)
    for (const t of tags) expect(t.length).toBeLessThanOrEqual(ETSY_TAG_MAX)
  })

  it('drops over-long keywords and fills with generic tags', () => {
    const tags = buildEtsyTags(plan)
    expect(tags).not.toContain('a keyword that is far too long for etsy')
    expect(tags).toContain('fractions')
    expect(tags).toContain('instant download')
    expect(tags).toHaveLength(ETSY_TAG_COUNT)
  })
})

describe('buildEtsyListingText', () => {
  it('includes title, tags, price and the AI-disclosure reminder', () => {
    const text = buildEtsyListingText(plan, { worksheetCount: 6, answerKeyCount: 3, totalQuestions: 40 })
    expect(text).toContain('TITLE (')
    expect(text).toContain('PRICE: $3.00')
    expect(text).toContain('40+ practice questions')
    expect(text).toContain('"Designed by" the seller')
    expect(text).toContain('AI tools helped create')
  })

  it('omits the question line when there are none', () => {
    const text = buildEtsyListingText(plan, { worksheetCount: 6, answerKeyCount: 3, totalQuestions: 0 })
    expect(text).not.toContain('practice questions')
  })
})
