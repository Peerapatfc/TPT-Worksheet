import { describe, it, expect, vi } from 'vitest'
import { isNsfwError, softenPrompt, generateSafeIllustration, generateIllustration } from '../src/llm/flux.js'

describe('D: Cloudflare NSFW false positive', () => {
  const nsfw = () => Object.assign(new Error('FLUX HTTP 400: [{"message":"AiError: AiError: Input prompt contains NSFW content. (x)","code":8007}]'), { status: 400 })

  it('isNsfwError recognises the Workers AI NSFW rejection only', () => {
    expect(isNsfwError(nsfw())).toBe(true)
    expect(isNsfwError(Object.assign(new Error('FLUX HTTP 500: boom'), { status: 500 }))).toBe(false)
  })

  it('softenPrompt rewords the subject (quantities and stacks out, wholesome lead-in)', () => {
    const s = softenPrompt('style, no text. several stacks of acorns. no text')
    expect(s).not.toMatch(/stacks|several/)
    expect(s).toMatch(/acorns/)
    expect(s).toMatch(/wholesome|family-friendly/i)
    expect(s.length).toBeLessThanOrEqual(900)
  })

  it('generateSafeIllustration retries a flagged prompt with a softened one, then the fallback', async () => {
    const gen = vi.fn()
      .mockRejectedValueOnce(nsfw())
      .mockRejectedValueOnce(nsfw())
      .mockResolvedValueOnce(Buffer.from('img'))
    const out = await generateSafeIllustration('several stacks of acorns', { generate: gen, fallbackPrompt: 'school supplies' })
    expect(out.toString()).toBe('img')
    expect(gen).toHaveBeenCalledTimes(3)
    expect(gen.mock.calls[1][0]).not.toMatch(/stacks/)
    expect(gen.mock.calls[2][0]).toBe('school supplies')
  })

  it('generateSafeIllustration does not retry other errors', async () => {
    const gen = vi.fn().mockRejectedValue(Object.assign(new Error('FLUX HTTP 401'), { status: 401 }))
    await expect(generateSafeIllustration('acorns', { generate: gen })).rejects.toThrow(/401/)
    expect(gen).toHaveBeenCalledTimes(1)
  })

  it('generateIllustration (Cloudflare call) retries the 8007 NSFW 400 with a softened prompt', async () => {
    const bodies = []
    const fetchImpl = vi.fn(async (_url, init) => {
      bodies.push(JSON.parse(init.body).prompt)
      if (bodies.length === 1) return new Response(JSON.stringify({ success: false, errors: [{ message: 'AiError: AiError: Input prompt contains NSFW content. (x)', code: 8007 }] }), { status: 400 })
      return new Response(JSON.stringify({ result: { image: Buffer.from('ok').toString('base64') } }), { status: 200 })
    })
    const env = { CLOUDFLARE_ACCOUNT_ID: 'a', CLOUDFLARE_API_TOKEN: 't' }
    const out = await generateIllustration('several stacks of acorns', { env, fetchImpl, retry: { retries: 0 } })
    expect(out.toString()).toBe('ok')
    expect(bodies).toHaveLength(2)
    expect(bodies[1]).not.toMatch(/stacks/)
  })
})
