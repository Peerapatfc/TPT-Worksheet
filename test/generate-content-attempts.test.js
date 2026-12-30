// generateContent retries up to 3 times and keeps the best attempt. A blank answer is
// never shippable, so an attempt without one must win over one with fewer other issues.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('fs', async (orig) => ({ ...(await orig()), writeFileSync: vi.fn(), mkdirSync: vi.fn() }))

const plan = {
  setTitle: 'Winter Geometry', gradeLevel: 'Grade 2', subject: 'Math', packageType: 'small', pageCount: 2,
  pages: [
    { pageNum: 2, type: 'worksheet', filename: 'a', imagePrompt: 'Addition.' },
    { pageNum: 3, type: 'worksheet', filename: 'b', imagePrompt: 'More addition.' },
  ],
}

const questions = (n, blankLast = false) => Array.from({ length: n }, (_, i) => ({
  num: i + 1, question: `What is ${i}+1?`, answer: blankLast && i === n - 1 ? '' : String(i + 1),
}))
const pages = (a, b) => ({ pages: [{ pageNum: 2, title: 'A', imageSpec: '', questions: a }, { pageNum: 3, title: 'B', imageSpec: '', questions: b }] })

function stubGroq(attempts) {
  let n = 0
  globalThis.fetch = vi.fn(async (_url, init) => {
    const name = JSON.parse(init.body).tools[0].function.name
    const args = name === 'generate_page_content' ? attempts[n++] : { pass: true, corrections: [] }
    return new Response(JSON.stringify({ id: 'x', object: 'chat.completion', choices: [{ index: 0, finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [{ id: 't', type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }), { status: 200, headers: { 'content-type': 'application/json' } })
  })
}

describe('generateContent attempt choice', () => {
  const realFetch = globalThis.fetch
  beforeEach(() => {
    vi.resetModules()
    vi.stubEnv('GROQ_API_KEY', 'x')
    vi.stubEnv('PAGE_RENDERER', '')
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => { globalThis.fetch = realFetch; vi.unstubAllEnvs(); vi.restoreAllMocks() })

  const shortPages = pages(questions(3), questions(3))
  const oneBlank = pages(questions(4), questions(4, true))

  for (const [order, attempts] of [['before', [shortPages, oneBlank, oneBlank]], ['after', [oneBlank, oneBlank, shortPages]]]) {
    it(`ships the attempt with no blank answer (it came ${order} the one with fewer issues)`, async () => {
      stubGroq(attempts)
      const { generateContent } = await import('../src/steps/generate-content.js')
      const out = await generateContent(structuredClone(plan))
      expect(out.pages.map(p => p.content.questions.length)).toEqual([3, 3])
    })
  }

  it('still fails when every attempt has a blank answer', async () => {
    stubGroq([oneBlank, oneBlank, oneBlank])
    const { generateContent } = await import('../src/steps/generate-content.js')
    await expect(generateContent(structuredClone(plan))).rejects.toThrow('empty answer')
  })
})
