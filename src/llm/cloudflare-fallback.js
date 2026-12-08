import { MODELS } from '../config/constants.js'
import { isDailyLimitExhausted } from './with-retry.js'
import { canReplayOnGemini } from './groq-fallback.js'

/**
 * Opt-in Cloudflare Workers AI fallback for Groq chat-completions calls (free 10k neurons/day).
 *
 * Enabled with GROQ_FALLBACK containing `cloudflare` (comma list, e.g. `gemini,cloudflare`)
 * plus CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN. It wraps the client groq() would
 * otherwise return: a call that ends in Groq's DAILY 429 (no Gemini tier) or in a failed
 * Gemini fallback is replayed on Workers AI gpt-oss-120b. Requests with a Groq built-in tool
 * (market-check's browser_search) are never replayed.
 *
 * Workers AI ignores a forced `tool_choice` object, so a forced tool call is sent as
 * `response_format: json_schema` and the JSON is wrapped back into a tool_calls entry.
 */

export const CLOUDFLARE_TIMEOUT_MS = 60_000

export function isCloudflareFallbackEnabled(env = process.env) {
  const tiers = (env.GROQ_FALLBACK ?? '').toLowerCase().split(',').map(s => s.trim())
  return tiers.includes('cloudflare') && Boolean((env.CLOUDFLARE_ACCOUNT_ID ?? '').trim()) && Boolean((env.CLOUDFLARE_API_TOKEN ?? '').trim())
}

/** An error that means "this tier is out": raw Groq daily 429, or the Gemini tier giving up. */
function shouldTryCloudflare(err) {
  return isDailyLimitExhausted(err) || /^Gemini fallback/.test(err?.message ?? '')
}

export function toCloudflareParams(params, model = MODELS.groqFallbackCloudflare) {
  const out = { ...params, model }
  const forced = out.tool_choice && typeof out.tool_choice === 'object' ? out.tools?.find(t => t.function?.name === out.tool_choice.function?.name) : null
  if (forced) {
    delete out.tools
    delete out.tool_choice
    out.response_format = { type: 'json_schema', json_schema: { name: forced.function.name, schema: forced.function.parameters } }
    out.messages = flattenToolHistory(out.messages ?? [])
  }
  return out
}
export function flattenToolHistory(messages) {
  return messages.map(m => {
    if (m.role === 'assistant' && m.tool_calls?.length) {
      return { role: 'assistant', content: m.tool_calls.map(tc => tc.function.arguments).join('\n') }
    }
    if (m.role === 'tool') return { role: 'user', content: m.content }
    return m
  })
}
export function asToolCallResult(result, toolName) {
  const message = result?.choices?.[0]?.message
  if (!message || message.tool_calls?.length) return result
  const raw = String(message.content ?? '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '')
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      message.tool_calls = [{ id: 'cf-json-schema', type: 'function', function: { name: toolName, arguments: raw } }]
    }
  } catch { /* not JSON — caller treats it as no tool call */ }
  return result
}

/** Wrap `inner` (plain Groq client or the Gemini-wrapped one) so a spent tier falls through to Cloudflare. */
export function withCloudflareFallback({ inner, getCloudflareClient, model = MODELS.groqFallbackCloudflare, timeoutMs = CLOUDFLARE_TIMEOUT_MS, warn = console.warn }) {
  let dailyLimitHit = false

  async function callCloudflare(body, options) {
    const result = await getCloudflareClient().chat.completions.create(toCloudflareParams(body, model), { ...options, signal: AbortSignal.timeout(timeoutMs) })
    const forced = body.tool_choice && typeof body.tool_choice === 'object' ? body.tool_choice.function?.name : null
    const shaped = forced ? asToolCallResult(result, forced) : result
    if (shaped && typeof shaped === 'object') Object.defineProperty(shaped, 'servedBy', { value: model, enumerable: false })
    return shaped
  }

  async function create(body, options) {
    const replayable = canReplayOnGemini(body)
    if (dailyLimitHit && replayable) return callCloudflare(body, options)
    try {
      return await inner.chat.completions.create(body, options)
    } catch (err) {
      if (!replayable || !shouldTryCloudflare(err)) throw err
      if (isDailyLimitExhausted(err)) dailyLimitHit = true
      warn(`Groq/Gemini unavailable (${String(err.message).slice(0, 80)}) — falling back to Cloudflare Workers AI ${model}`)
      return callCloudflare(body, options)
    }
  }

  const wrapped = Object.create(inner)
  wrapped.chat = Object.create(inner.chat ?? null)
  wrapped.chat.completions = Object.create(inner.chat?.completions ?? null)
  wrapped.chat.completions.create = create
  return wrapped
}
