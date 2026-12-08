import { describe, it, expect } from 'vitest'
import { isOpenEndedQuestion, validateSchema } from '../src/steps/generate-content.js'

describe('isOpenEndedQuestion', () => {
  it.each([
    'Draw a leaf you saw this fall in the space provided.',
    'How many points (or lobes) does your leaf have?',
    'Did you include a leaf with three points? (yes/no)',
    'Write a sentence describing the colors in your collage.',
    'Write one word to describe its color.',
    'Describe the place where this plant lives.',
    // Real failures from the Thanksgiving set: several answers are acceptable.
    'What type of food might appear on a Thanksgiving gratitude list?',
    'Name one thing most people write in a gratitude list.',
    'Give another common item that appears on a gratitude list.',
    'What feeling is frequently expressed in gratitude entries?',
    'Which word best describes the feeling after the surprise is revealed?',
    'What theme does the story emphasize?',
    'What is the most likely next sentence?',
    'Which option best continues the idea of a surprise that involves sharing?',
    'What is one reason cranberry sauce is served with the meal?',
    'Which season do most gratitude lists mention?',
  ])('flags %s', q => expect(isOpenEndedQuestion(q)).toBe(true))

  it.each([
    'Which plant part takes in water from the soil?',
    'Write the missing number: 4 + __ = 9',
    'Which tool do you use to rub over the leaf?',
    'True or false: Leaves help plants make food.',
    'Name the season that follows fall.',
    'Which of the foods is most often the main dish at a Thanksgiving dinner?',
    'Which country is famous for serving turkey on Thanksgiving? Write US, Canada, or Both.',
    'Which word best describes a fox: fast or slow?',
    'Which material is most likely to float, a rock or a cork?',
  ])('allows %s', q => expect(isOpenEndedQuestion(q)).toBe(false))

  it('is reported by validateSchema without counting as an empty answer', () => {
    const data = { pages: [{ pageNum: 2, questions: ['a', 'b', 'c', 'd'].map((x, i) => ({ num: i + 1, question: i === 0 ? 'Did you include a leaf?' : `${x}?`, answer: 'x' })) }] }
    expect(validateSchema(data, [{ pageNum: 2 }], 'small')).toEqual(['page 2 q1 open-ended question'])
  })
})
