import { describe, it, expect } from 'vitest'
import { clockPageSvg, validateClock, clockQuestions, handAngles, formatTime } from '../src/lib/clock-page.js'
import { isClockPage } from '../src/steps/generate-pages.js'
import { applyClockQuestions, validateSchema } from '../src/steps/generate-content.js'

const plan = { setTitle: 'Time & Me', gradeLevel: 'Grade 1', pageCount: 6, themeColor: '#0E7490' }
const clock = (...times) => ({ title: 'Half Hours', clocks: times.map(([hour, minute]) => ({ hour, minute })) })
const page = (c) => ({ pageNum: 2, type: 'worksheet', filename: 'w', content: { clock: c, questions: [] } })

describe('clock geometry', () => {
  it('puts the hour hand halfway between numbers on a half hour', () => {
    expect(handAngles({ hour: 3, minute: 30 })).toEqual({ hour: 105, minute: 180 })
    expect(handAngles({ hour: 12, minute: 0 })).toEqual({ hour: 0, minute: 0 })
  })
  it('formats answers', () => {
    expect(formatTime({ hour: 7, minute: 0 })).toBe('7:00')
    expect(formatTime({ hour: 12, minute: 30 })).toBe('12:30')
  })
})

describe('validateClock', () => {
  it('accepts valid clocks', () => expect(validateClock(clock([3, 30], [12, 0]))).toEqual([]))
  it('rejects bad hour, bad minute, too few and too many', () => {
    expect(validateClock(clock([0, 30], [3, 30])).join()).toMatch(/hour/)
    expect(validateClock(clock([3, 20], [3, 30])).join()).toMatch(/minute/)
    expect(validateClock(clock([3, 30]))).toHaveLength(1)
    expect(validateClock(clock(...Array(7).fill([3, 0]))).join()).toMatch(/max/)
  })
})

describe('clockPageSvg', () => {
  it('draws one face per clock, 12 numbers each, and a letter label', () => {
    const svg = clockPageSvg(plan, page(clock([3, 30], [9, 0], [12, 30], [6, 0])))
    expect((svg.match(/stroke-width="9"/g) ?? []).length).toBe(4) // one hour hand per clock
    for (const l of 'ABCD') expect(svg).toContain(`>${l}</text>`)
    expect(svg).not.toContain('>E</text>')
    expect(svg).toContain('Half Hours')
  })
})

describe('questions and routing', () => {
  it('derives questions and answers from the drawn clocks', () => {
    expect(clockQuestions(clock([3, 30], [9, 0]))).toEqual([
      { num: 1, question: 'What time does clock A show?', answer: '3:30' },
      { num: 2, question: 'What time does clock B show?', answer: '9:00' },
    ])
  })
  it('applyClockQuestions overwrites model questions and drops invalid clocks', () => {
    const data = { pages: [
      { pageNum: 1, clock: clock([4, 0], [5, 30]), questions: [{ num: 1, question: 'junk', answer: 'x' }], imageSpec: 'clocks' },
      { pageNum: 2, clock: clock([4, 20], [5, 30]), questions: [{ num: 1, question: 'keep', answer: 'y' }] },
    ] }
    applyClockQuestions(data)
    expect(data.pages[0].questions.map(q => q.answer)).toEqual(['4:00', '5:30'])
    expect(data.pages[0].imageSpec).toBe('')
    expect(data.pages[1].clock).toBeUndefined()
    expect(data.pages[1].questions[0].answer).toBe('y')
  })
  it('routes only valid clock pages to code', () => {
    expect(isClockPage(page(clock([3, 30], [9, 0])))).toBe(true)
    expect(isClockPage(page(clock([3, 20], [9, 0])))).toBe(false)
    expect(isClockPage({ ...page(clock([3, 30], [9, 0])), type: 'answer_key' })).toBe(false)
  })
  it('validateSchema needs no model questions on a clock page but flags a bad clock', () => {
    const pages = [{ pageNum: 1 }]
    expect(validateSchema({ pages: [{ pageNum: 1, clock: clock([3, 30], [9, 0]), questions: [] }] }, pages)).toEqual([])
    expect(validateSchema({ pages: [{ pageNum: 1, clock: clock([3, 20], [9, 0]), questions: [] }] }, pages).join()).toMatch(/minute/)
  })
})
