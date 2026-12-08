import { describe, it, expect, vi, beforeEach } from 'vitest'
import { resolveBrainstormProvider } from '../src/lib/brainstorm-provider.js'
import { brainstorm } from '../src/steps/brainstorm.js'
import { MODELS } from '../src/config/constants.js'
import { resetUsage, costSummary } from '../src/lib/cost-tracker.js'
import { resetReviewNotes, reviewNotes } from '../src/lib/review-notes.js'

describe('resolveBrainstormProvider', () => {
  it('defaults to openai gpt-4o when unset', () => {
    const r = resolveBrainstormProvider({})
    expect(r.provider).toBe('openai')
    expect(r.model).toBe(MODELS.brainstorm)
    expect(r.maxTokens).toBe(4000)
  })

  it('treats an empty value and "openai" as openai without warning', () => {
    const warn = vi.fn()
    expect(resolveBrainstormProvider({ BRAINSTORM_PROVIDER: '' }, { warn }).provider).toBe('openai')
    expect(resolveBrainstormProvider({ BRAINSTORM_PROVIDER: 'OpenAI' }, { warn }).provider).toBe('openai')
    expect(warn).not.toHaveBeenCalled()
  })

  it('selects groq gpt-oss-120b with a larger token budget (reasoning tokens count)', () => {
    const r = resolveBrainstormProvider({ BRAINSTORM_PROVIDER: ' groq ' })
    expect(r.provider).toBe('groq')
    expect(r.model).toBe('openai/gpt-oss-120b')
    expect(r.maxTokens).toBeGreaterThan(4000)
  })

  it('falls back to openai with a warning on an unknown value', () => {
    const warn = vi.fn()
    const r = resolveBrainstormProvider({ BRAINSTORM_PROVIDER: 'anthropic' }, { warn })
    expect(r.provider).toBe('openai')
    expect(r.model).toBe(MODELS.brainstorm)
    expect(warn).toHaveBeenCalledOnce()
    expect(warn.mock.calls[0][0]).toMatch(/anthropic/)
  })
})

// A plan that passes validate() for the small tier: 1 cover + 10 worksheets (+5 keys added in code).
function validPlan(overrides = {}) {
  const pages = [{ pageNum: 1, type: 'cover', filename: 'cover', imagePrompt: 'A cover showing a red apple.' }]
  for (let i = 0; i < 10; i++) {
    pages.push({ pageNum: i + 2, type: 'worksheet', filename: `ws_${i + 1}`, imagePrompt: 'A page with five addition problems.' })
  }
  return {
    setTitle: 'Apple Addition',
    pages,
    tptListing: { title: 'Apple Addition | Grade 1', description: 'Fun set.', subjectAreas: ['Arithmetic'], tags: ['Worksheets', 'Printables'], teachingDuration: '30 minutes', keywords: [] },
    ...overrides,
  }
}

function mockClient(responses) {
  const create = vi.fn()
  for (const plan of responses) {
    create.mockResolvedValueOnce({
      usage: { prompt_tokens: 100, completion_tokens: 50 },
      choices: [{ message: {
        role: 'assistant', content: null, reasoning: 'thinking…',
        tool_calls: [{ id: `call_${create.mock.calls.length}`, type: 'function', function: { name: 'generate_worksheet_plan', arguments: JSON.stringify(plan) } }],
      } }],
    })
  }
  return { client: { chat: { completions: { create } } }, create }
}

describe('brainstorm — provider wiring', () => {
  beforeEach(() => resetUsage())

  it('calls the injected client with the groq model and records usage under it', async () => {
    const { client, create } = mockClient([validPlan()])
    const plan = await brainstorm('Grade 1', 30, [], 'small', 'May', { client, env: { BRAINSTORM_PROVIDER: 'groq' } })
    expect(plan.setTitle).toBe('Apple Addition')
    expect(create).toHaveBeenCalledOnce()
    const req = create.mock.calls[0][0]
    expect(req.model).toBe('openai/gpt-oss-120b')
    expect(req.max_tokens).toBeGreaterThan(4000)
    expect(req.tool_choice).toEqual({ type: 'function', function: { name: 'generate_worksheet_plan' } })
    expect(JSON.stringify(costSummary())).toContain('openai/gpt-oss-120b')
  })

  it('uses gpt-4o with 4000 tokens by default', async () => {
    const { client, create } = mockClient([validPlan()])
    await brainstorm('Grade 1', 30, [], 'small', 'May', { client, env: {} })
    const req = create.mock.calls[0][0]
    expect(req.model).toBe('gpt-4o')
    expect(req.max_tokens).toBe(4000)
  })

  it('retries after a validation failure without echoing the non-standard reasoning field', async () => {
    const { client, create } = mockClient([validPlan({ setTitle: '' }), validPlan()])
    await brainstorm('Grade 1', 30, [], 'small', 'May', { client, env: { BRAINSTORM_PROVIDER: 'groq' } })
    expect(create).toHaveBeenCalledTimes(2)
    const retryMessages = create.mock.calls[1][0].messages
    const assistant = retryMessages.find(m => m.role === 'assistant')
    expect(assistant).not.toHaveProperty('reasoning')
    expect(assistant.tool_calls).toHaveLength(1)
    expect(retryMessages.at(-1)).toMatchObject({ role: 'tool', content: expect.stringMatching(/Validation failed/) })
  })
})

// The 400 Groq returns when gpt-oss writes prose instead of calling the forced tool.
function toolUseFailed() {
  const err = new Error('400 Tool choice is required, but model did not call a tool')
  err.status = 400
  err.code = 'tool_use_failed'
  err.error = { message: 'Tool choice is required, but model did not call a tool', type: 'invalid_request_error', code: 'tool_use_failed' }
  return err
}

function planResponse(plan, servedBy) {
  const res = {
    usage: { prompt_tokens: 100, completion_tokens: 50 },
    choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'call_x', type: 'function', function: { name: 'generate_worksheet_plan', arguments: JSON.stringify(plan) } }] } }],
  }
  if (servedBy) Object.defineProperty(res, 'servedBy', { value: servedBy, enumerable: false })
  return res
}

describe('brainstorm — Groq 400 tool_use_failed', () => {
  const env = { BRAINSTORM_PROVIDER: 'groq' }
  beforeEach(() => { resetUsage(); resetReviewNotes(); vi.spyOn(console, 'warn').mockImplementation(() => {}) })

  it('resends the same request after a tool_use_failed and succeeds without the fallback', async () => {
    const create = vi.fn().mockRejectedValueOnce(toolUseFailed()).mockResolvedValueOnce(planResponse(validPlan()))
    const createOnGemini = vi.fn()
    const plan = await brainstorm('Grade 1', 30, [], 'small', 'May', { client: { chat: { completions: { create, createOnGemini } } }, env })
    expect(plan.setTitle).toBe('Apple Addition')
    expect(create).toHaveBeenCalledTimes(2)
    expect(create.mock.calls[1][0]).toEqual(create.mock.calls[0][0])
    expect(create.mock.calls[1][0].messages).toHaveLength(1)
    expect(createOnGemini).not.toHaveBeenCalled()
  })

  it('does not spend the validate() retry budget on tool_use_failed', async () => {
    // 2 tool_use_failed, then 3 invalid plans, then a valid one: within both budgets.
    const create = vi.fn()
      .mockRejectedValueOnce(toolUseFailed())
      .mockRejectedValueOnce(toolUseFailed())
      .mockResolvedValueOnce(planResponse(validPlan({ setTitle: '' })))
      .mockResolvedValueOnce(planResponse(validPlan({ setTitle: '' })))
      .mockResolvedValueOnce(planResponse(validPlan({ setTitle: '' })))
      .mockResolvedValueOnce(planResponse(validPlan()))
    const plan = await brainstorm('Grade 1', 30, [], 'small', 'May', { client: { chat: { completions: { create } } }, env })
    expect(plan.setTitle).toBe('Apple Addition')
    expect(create).toHaveBeenCalledTimes(6)
  })

  it('runs the call on the Gemini fallback when tool_use_failed persists and records cost under Gemini', async () => {
    const create = vi.fn().mockRejectedValue(toolUseFailed())
    const createOnGemini = vi.fn().mockResolvedValue(planResponse(validPlan(), MODELS.groqFallbackGemini))
    const plan = await brainstorm('Grade 1', 30, [], 'small', 'May', { client: { chat: { completions: { create, createOnGemini } } }, env })
    expect(plan.setTitle).toBe('Apple Addition')
    expect(create).toHaveBeenCalledTimes(3)
    expect(createOnGemini).toHaveBeenCalledOnce()
    expect(createOnGemini.mock.calls[0][0]).toEqual(create.mock.calls[0][0])
    expect(JSON.stringify(costSummary())).toContain(MODELS.groqFallbackGemini)
    // One note only: the tool_use_failed replay note, not also the generic servedBy note.
    const notes = reviewNotes().filter(n => n.kind === 'fallback')
    expect(notes).toHaveLength(1)
    expect(notes[0].message).toMatch(/^Brainstorm ran on Gemini: Groq returned 400 tool_use_failed/)
  })

  it('throws the 400 when tool_use_failed persists and no fallback is configured', async () => {
    const create = vi.fn().mockRejectedValue(toolUseFailed())
    await expect(brainstorm('Grade 1', 30, [], 'small', 'May', { client: { chat: { completions: { create } } }, env }))
      .rejects.toMatchObject({ status: 400, code: 'tool_use_failed' })
    expect(create).toHaveBeenCalledTimes(3)
  })

  it('fails fast on any other 400 (no retry, no fallback)', async () => {
    const bad = Object.assign(new Error('400 Invalid parameter: max_tokens'), { status: 400, code: 'invalid_request_error' })
    const create = vi.fn().mockRejectedValue(bad)
    const createOnGemini = vi.fn()
    await expect(brainstorm('Grade 1', 30, [], 'small', 'May', { client: { chat: { completions: { create, createOnGemini } } }, env }))
      .rejects.toBe(bad)
    expect(create).toHaveBeenCalledOnce()
    expect(createOnGemini).not.toHaveBeenCalled()
  })
})
