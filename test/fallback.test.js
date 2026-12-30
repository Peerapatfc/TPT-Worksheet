import { describe, it, expect, vi } from 'vitest'
import { isDailyQuota, toCloudflareParams, withDailyQuotaFallback, asToolCallResult, flattenToolHistory } from '../src/llm/fallback.js'

const err = (status, message) => Object.assign(new Error(message), { status })
const tpd = err(429, 'Rate limit reached on tokens per day (TPD): Limit 200000, Used 198741')
const tpm = err(429, 'Rate limit reached on tokens per minute (TPM): Limit 8000')
const client = (impl) => ({ chat: { completions: { create: vi.fn(impl) } } })

describe('isDailyQuota', () => {
  it('matches only a daily-quota 429', () => {
    expect(isDailyQuota(tpd)).toBe(true)
    expect(isDailyQuota(tpm)).toBe(false)
    expect(isDailyQuota(err(500, 'tokens per day'))).toBe(false)
  })
})

const tool = { type: 'function', function: { name: 'x', parameters: { type: 'object', properties: { a: { type: 'string' } } } } }
const forced = { type: 'function', function: { name: 'x' } }

describe('toCloudflareParams', () => {
  it('turns a forced tool call into a json_schema response_format and prefixes the model', () => {
    const out = toCloudflareParams({ model: 'openai/gpt-oss-120b', tools: [tool], tool_choice: forced, max_tokens: 5, messages: [] })
    expect(out.model).toBe('@cf/openai/gpt-oss-120b')
    expect(out.tools).toBeUndefined()
    expect(out.tool_choice).toBeUndefined()
    expect(out.response_format).toEqual({ type: 'json_schema', json_schema: { name: 'x', schema: tool.function.parameters } })
    expect(out.max_tokens).toBe(5)
  })
  it('leaves non-forced requests alone apart from the model prefix', () => {
    const out = toCloudflareParams({ model: '@cf/openai/gpt-oss-120b', tool_choice: 'auto', tools: [tool] })
    expect(out).toEqual({ model: '@cf/openai/gpt-oss-120b', tool_choice: 'auto', tools: [tool] })
  })
})

describe('flattenToolHistory', () => {
  it('flattens tool_calls and tool results', () => {
    const out = flattenToolHistory([
      { role: 'user', content: 'q' },
      { role: 'assistant', content: null, tool_calls: [{ id: '1', type: 'function', function: { name: 'x', arguments: '{"a":"1"}' } }] },
      { role: 'tool', tool_call_id: '1', content: 'fix this' },
    ])
    expect(out).toEqual([{ role: 'user', content: 'q' }, { role: 'assistant', content: '{"a":"1"}' }, { role: 'user', content: 'fix this' }])
  })
})

describe('asToolCallResult', () => {
  const res = (content) => ({ choices: [{ message: { role: 'assistant', content } }] })
  it('wraps a JSON object (also inside a code fence) as a tool call', () => {
    expect(asToolCallResult(res('{"a":"1"}'), 'x').choices[0].message.tool_calls[0].function).toEqual({ name: 'x', arguments: '{"a":"1"}' })
    expect(asToolCallResult(res('```json\n{"a":"1"}\n```'), 'x').choices[0].message.tool_calls[0].function.arguments).toBe('{"a":"1"}')
  })
  it('leaves prose, arrays and existing tool calls alone', () => {
    expect(asToolCallResult(res('Here you go'), 'x').choices[0].message.tool_calls).toBeUndefined()
    expect(asToolCallResult(res('[1]'), 'x').choices[0].message.tool_calls).toBeUndefined()
    const existing = { choices: [{ message: { tool_calls: [{ id: 'k' }] } }] }
    expect(asToolCallResult(existing, 'x').choices[0].message.tool_calls).toEqual([{ id: 'k' }])
  })
})

describe('withDailyQuotaFallback', () => {
  const params = { model: 'openai/gpt-oss-120b', tools: [tool], tool_choice: forced, messages: [] }
  const deps = { enabled: () => true, warn: () => {} }

  it('uses the primary when it works', async () => {
    const a = client(async () => 'A')
    const b = client(async () => 'B')
    expect(await withDailyQuotaFallback(a, () => b, deps).chat.completions.create(params)).toBe('A')
    expect(b.chat.completions.create).not.toHaveBeenCalled()
  })
  it('falls back with rewritten params on a daily-quota 429', async () => {
    const a = client(async () => { throw tpd })
    const b = client(async () => ({ choices: [{ message: { content: '{"a":"1"}' } }] }))
    const r = await withDailyQuotaFallback(a, () => b, deps).chat.completions.create(params)
    expect(b.chat.completions.create.mock.calls[0][0]).toMatchObject({ model: '@cf/openai/gpt-oss-120b', response_format: { type: 'json_schema' } })
    expect(r.choices[0].message.tool_calls[0].function.name).toBe('x')
  })
  it('rethrows a per-minute 429, other errors, and any error when Cloudflare is not configured', async () => {
    for (const [e, enabled] of [[tpm, true], [err(500, 'boom'), true], [tpd, false]]) {
      const a = client(async () => { throw e })
      const b = client(async () => 'B')
      await expect(withDailyQuotaFallback(a, () => b, { enabled: () => enabled, warn: () => {} }).chat.completions.create(params)).rejects.toBe(e)
      expect(b.chat.completions.create).not.toHaveBeenCalled()
    }
  })
})

// A request bigger than Groq's per-minute token limit can never pass by waiting.
describe('request too large (413)', () => {
  const tooLarge = err(413, 'Request too large for model `openai/gpt-oss-120b` on tokens per minute (TPM): Limit 8000, Requested 9775')

  it('goes to Cloudflare and says why', async () => {
    const primary = client(async () => { throw tooLarge })
    const secondary = client(async () => ({ choices: [{ message: { content: '{"a":"1"}' } }] }))
    const warn = vi.fn()
    const wrapped = withDailyQuotaFallback(primary, () => secondary, { enabled: () => true, warn })
    const result = await wrapped.chat.completions.create({ model: 'openai/gpt-oss-120b', tools: [tool], tool_choice: forced, messages: [] })
    expect(result.choices[0].message.tool_calls[0].function.arguments).toBe('{"a":"1"}')
    expect(result.servedBy).toBe('@cf/openai/gpt-oss-120b')
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/too large.*falling back/i))
  })

  it('is thrown unchanged when Cloudflare is not configured', async () => {
    const primary = client(async () => { throw tooLarge })
    const wrapped = withDailyQuotaFallback(primary, () => null, { enabled: () => false })
    await expect(wrapped.chat.completions.create({ model: 'm', messages: [] })).rejects.toBe(tooLarge)
  })
})
