import { MODELS } from '../config/constants.js'
import { withRetry } from './with-retry.js'
import { recordUsage } from '../lib/cost-tracker.js'

const TIMEOUT_MS = 60_000

/** True when both Cloudflare Workers AI credentials are set. Pure. */
export const hasCloudflareCreds = (env = process.env) =>
  !!(env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_API_TOKEN)

/**
 * Generate one illustration with Cloudflare Workers AI FLUX.1 [schnell].
 * Returns the raw image (base64-decoded JPEG, 1024×1024). Throws an Error with
 * `.status` on HTTP failure so withRetry retries 429/500/503.
 * Counted under the `bucket` cost step (default `cover_illustration`; pages use
 * `page_illustration`) — free tier → USD 0.
 *
 * @param {string} prompt  ≤ ~900 chars (FLUX takes ~256 tokens)
 * @param {{ env?: object, fetchImpl?: typeof fetch, retry?: object, bucket?: string }} [opts]
 * @returns {Promise<Buffer>}
 */
export async function generateIllustration(prompt, { fallbackPrompt, ...opts } = {}) {
  return generateSafeIllustration(prompt, { generate: (p) => generateOnce(p, opts), fallbackPrompt })
}

async function generateOnce(prompt, { env = process.env, fetchImpl = fetch, retry = {}, bucket = 'cover_illustration' } = {}) {
  if (!hasCloudflareCreds(env)) throw new Error('CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN not set')
  const url = `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/ai/run/${MODELS.coverIllustration}`

  const image = await withRetry(async () => {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, steps: 8 }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const body = await res.text()
    let json = null
    try { json = JSON.parse(body) } catch { /* non-JSON error page */ }
    if (!res.ok || !json?.result?.image) {
      const detail = json?.errors ? JSON.stringify(json.errors) : body.slice(0, 200)
      throw Object.assign(new Error(`FLUX HTTP ${res.status}: ${detail}`), { status: res.status })
    }
    return json.result.image
  }, { label: 'Cloudflare FLUX', ...retry })

  recordUsage(bucket, MODELS.coverIllustration, {})
  return Buffer.from(image, 'base64')
}

// Workers AI rejects some harmless prompts as NSFW (HTTP 400, code 8007): the 11-29
// "several stacks of acorns" page lost its art. The flag is not retryable as-is, so
// the prompt is reworded once, then (optionally) replaced by a generic safe prompt.
const MAX_PROMPT = 900
const RISKY = /\b(?:several|many|lots of|a lot of|piles?|stacks?|stacked|heaps?|bunch(?:es)?|naked|nude|bare|body|bodies|skin|kiss(?:es|ing)?|beds?|bath(?:s|ing)?|sexy|hot|wet|nuts?|balls?|shoot(?:ing)?|guns?|blood|kill(?:ing)?|dead|drugs?|beer|wine)\b(?:\s+of\b)?/gi

/** True for the Workers AI "Input prompt contains NSFW content" rejection. Pure. */
export const isNsfwError = (err) => /\bNSFW\b|"code":\s*8007\b/i.test(String(err?.message ?? ''))

/** The prompt with words that can trip the NSFW filter removed, led by a wholesome tag. Pure. */
export function softenPrompt(prompt) {
  const s = String(prompt ?? '').replace(RISKY, ' ').replace(/\s+([,.])/g, '$1').replace(/\s{2,}/g, ' ').trim()
  return `wholesome family-friendly children's illustration, ${s}`.slice(0, MAX_PROMPT)
}

/**
 * `generate(prompt)`, retried on an NSFW rejection with softenPrompt(prompt), then with
 * `fallbackPrompt` when given. Any other error is thrown at once.
 */
export async function generateSafeIllustration(prompt, { generate, fallbackPrompt } = {}) {
  const tries = [prompt, softenPrompt(prompt), fallbackPrompt].filter(Boolean)
  let last
  for (const [i, p] of tries.entries()) {
    try {
      return await generate(p)
    } catch (err) {
      if (!isNsfwError(err)) throw err
      last = err
      if (i < tries.length - 1) console.warn(`FLUX flagged the prompt as NSFW (false positive) — retrying with a ${i === 0 ? 'softened' : 'generic'} prompt`)
    }
  }
  throw last
}
