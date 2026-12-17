import { describe, it, expect } from 'vitest'
import { pageIllustrationSubject } from '../src/lib/illustrations.js'
import { topicObjects } from '../src/lib/flux-subject.js'

// A live "Holiday Money Math Worksheets" set drew a chalkboard reading "HOLIDAS TOAL"
// because the subject was built from page-title words ("find total value holiday themed
// objects"). An abstract set topic must draw its concrete objects instead.
describe('page illustration subject for an abstract set topic', () => {
  const plan = { setTitle: 'Holiday Money Math Worksheets', subject: 'Math' }

  it('uses the topic objects, not page-title words', () => {
    for (const title of ['Compare Coin Totals', 'Holiday Party Snack Math', 'Find the Change']) {
      const s = pageIllustrationSubject(plan, { pageNum: 3, content: { title } })
      expect(s).toBe(topicObjects('money'))
      expect(s).not.toMatch(/themed objects|total|value|compare/i)
    }
  })

  it('still falls back to title words when the set topic has no concrete objects', () => {
    expect(pageIllustrationSubject({ setTitle: 'CVC Word Families', subject: 'ELA' }, { content: { title: 'Fill in the Missing CVC Word' } }))
      .toBe('cheerful ela classroom objects')
  })
})
