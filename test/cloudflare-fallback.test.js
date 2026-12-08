import { describe, it, expect, vi } from 'vitest'
import { withCloudflareFallback, isCloudflareFallbackEnabled, toCloudflareParams, flattenToolHistory, asToolCallResult } from '../src/llm/cloudflare-fallback.js'
import { isGeminiFallbackEnabled } from '../src/llm/groq-fallback.js'
import { MODELS } from '../src/config/constants.js'

const err = (status, message) => Object.assign(new Error(message), { status })
const DAILY = () => err(429, 'Rate limit on tokens per day (TPD): Limit 200000, Used 199900')
const TPM = () => err(429, 'Rate limit on tokens per minute (TPM): Limit 8000')
const client = impl => ({ chat: { completions: { create: vi.fn(impl) } } })
const tool = { type: 'function', function: { name: 'x', parameters: { type: 'object', properties: { a: { type: 'string' } } } } }
const forced = { type: 'function', function: { name: 'x' } }
const body = (extra = {}) => ({ model: 'openai/gpt-oss-120b', tools: [tool], tool_choice: forced, messages: [{ role: 'user', content: 'hi' }], ...extra })
const cfOk = () => ({ choices: [{ message: { role: 'assistant', content: '{"a":"1"}' } }] })

describe('env flags', () => {
  it('cloudflare needs the tier name and both credentials', () => {
    const full = { GROQ_FALLBACK: 'cloudflare', CLOUDFLARE_ACCOUNT_ID: 'a', CLOUDFLARE_API_TOKEN: 't' }
    expect(isCloudflareFallbackEnabled(full)).toBe(true)
    expect(isCloudflareFallbackEnabled({ ...full, GROQ_FALLBACK: 'gemini, Cloudflare' })).toBe(true)
    expect(isCloudflareFallbackEnabled({ ...full, GROQ_FALLBACK: 'gemini' })).toBe(false)
    expect(isCloudflareFallbackEnabled({ ...full, CLOUDFLARE_API_TOKEN: '' })).toBe(false)
  })
  it('gemini flag accepts a comma list', () => {
    expect(isGeminiFallbackEnabled({ GROQ_FALLBACK: 'gemini,cloudflare', GEMINI_API_KEY: 'k' })).toBe(true)
    expect(isGeminiFallbackEnabled({ GROQ_FALLBACK: 'cloudflare', GEMINI_API_KEY: 'k' })).toBe(false)
  })
})

describe('toCloudflareParams', () => {
  it('turns a forced tool call into json_schema and swaps the model', () => {
    const out = toCloudflareParams(body())
    expect(out.model).toBe(MODELS.groqFallbackCloudflare)
    expect(out.tools).toBeUndefined()
    expect(out.tool_choice).toBeUndefined()
    expect(out.response_format).toEqual({ type: 'json_schema', json_schema: { name: 'x', schema: tool.function.parameters } })
  })
  it('keeps non-forced tool requests', () => {
    const out = toCloudflareParams({ model: 'm', tool_choice: 'auto', tools: [tool] })
    expect(out.tools).toEqual([tool])
  })
})

describe('flattenToolHistory / asToolCallResult', () => {
  it('flattens tool turns', () => {
    expect(flattenToolHistory([
      { role: 'assistant', content: null, tool_calls: [{ id: '1', type: 'function', function: { name: 'x', arguments: '{"a":"1"}' } }] },
      { role: 'tool', tool_call_id: '1', content: 'fix' },
    ])).toEqual([{ role: 'assistant', content: '{"a":"1"}' }, { role: 'user', content: 'fix' }])
  })
  it('wraps JSON (even fenced) as a tool call and leaves prose alone', () => {
    const r = c => ({ choices: [{ message: { content: c } }] })
    expect(asToolCallResult(r('```json\n{"a":"1"}\n```'), 'x').choices[0].message.tool_calls[0].function.arguments).toBe('{"a":"1"}')
    expect(asToolCallResult(r('hello'), 'x').choices[0].message.tool_calls).toBeUndefined()
  })
})

describe('withCloudflareFallback', () => {
  const make = (innerImpl, cfImpl = async () => cfOk()) => {
    const inner = client(innerImpl)
    const cf = client(cfImpl)
    const warn = vi.fn()
    return { inner, cf, warn, wrapped: withCloudflareFallback({ inner, getCloudflareClient: () => cf, warn }) }
  }

  it('passes inner results through', async () => {
    const { wrapped, cf } = make(async () => 'ok')
    expect(await wrapped.chat.completions.create(body())).toBe('ok')
    expect(cf.chat.completions.create).not.toHaveBeenCalled()
  })

  it('replays a daily-limit 429 on Cloudflare as a tool call, marks servedBy, then stays on Cloudflare', async () => {
    const { wrapped, inner, cf, warn } = make(async () => { throw DAILY() })
    const r = await wrapped.chat.completions.create(body())
    expect(r.choices[0].message.tool_calls[0].function.arguments).toBe('{"a":"1"}')
    expect(r.servedBy).toBe(MODELS.groqFallbackCloudflare)
    await wrapped.chat.completions.create(body())
    expect(inner.chat.completions.create).toHaveBeenCalledTimes(1)
    expect(cf.chat.completions.create).toHaveBeenCalledTimes(2)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('falls through when the Gemini tier gave up', async () => {
    const { wrapped, cf } = make(async () => { throw new Error('Gemini fallback (m) failed: 503') })
    await wrapped.chat.completions.create(body())
    expect(cf.chat.completions.create).toHaveBeenCalledTimes(1)
  })

  it('does not touch per-minute 429s, other errors, or built-in-tool requests', async () => {
    const a = make(async () => { throw TPM() })
    await expect(a.wrapped.chat.completions.create(body())).rejects.toThrow('per minute')
    const b = make(async () => { throw err(400, 'bad') })
    await expect(b.wrapped.chat.completions.create(body())).rejects.toThrow('bad')
    const c = make(async () => { throw DAILY() })
    await expect(c.wrapped.chat.completions.create({ ...body(), tools: [{ type: 'browser_search' }] })).rejects.toThrow('per day')
    for (const m of [a, b, c]) expect(m.cf.chat.completions.create).not.toHaveBeenCalled()
  })

  it('keeps inherited helpers such as createOnGemini', () => {
    const inner = client(async () => 1)
    inner.chat.completions.createOnGemini = () => 'g'
    const w = withCloudflareFallback({ inner, getCloudflareClient: () => client(async () => 1) })
    expect(w.chat.completions.createOnGemini()).toBe('g')
  })
})
