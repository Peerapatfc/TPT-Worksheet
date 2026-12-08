import { describe, it, expect } from 'vitest'
import { buildPrompt } from '../src/steps/generate-pages.js'

const basePlan = {
  setTitle: 'Fractions Fun',
  gradeLevel: 'Grade 3',
  pageCount: 6,
  themeColor: '#1B4F8A',
  pages: [
    { pageNum: 2, type: 'worksheet', content: { questions: [{ num: 1, question: 'What is 1/2 + 1/2?', answer: '1' }] } },
    { pageNum: 3, type: 'worksheet', content: { questions: [{ num: 2, question: 'What is 1/4 of 8?', answer: '2' }] } },
  ],
}

describe('buildPrompt', () => {
  it('always embeds the theme color in the frame and the header info', () => {
    const page = { pageNum: 1, type: 'cover', imagePrompt: 'a cover' }
    const prompt = buildPrompt(basePlan, page)
    expect(prompt).toContain('#1B4F8A')
    expect(prompt).toContain('"Fractions Fun" | Grade 3 | Page 1 of 6')
    expect(prompt).toContain('a cover')
  })

  it('includes exact visual data and questions for a worksheet page', () => {
    const page = {
      pageNum: 2,
      type: 'worksheet',
      imagePrompt: 'practice page',
      content: { imageSpec: 'bar chart: cats=5, dogs=8', questions: [{ num: 1, question: 'How many cats?', answer: '5' }] },
    }
    const prompt = buildPrompt(basePlan, page)
    expect(prompt).toContain('EXACT VISUAL DATA')
    expect(prompt).toContain('bar chart: cats=5, dogs=8')
    expect(prompt).toContain('Questions to include')
    expect(prompt).toContain('1. How many cats?')
  })
})

describe('buildPrompt — page description is never printed', () => {
  it('tells the image model not to print the page description as text', () => {
    const page = { pageNum: 2, type: 'worksheet', imagePrompt: 'Create mini-book pages for students', content: { questions: [] } }
    const prompt = buildPrompt(basePlan, page)
    expect(prompt).toMatch(/never print this description or any instruction as text/)
    expect(prompt.indexOf('never print this description')).toBeLessThan(prompt.indexOf('Create mini-book pages'))
  })
})
