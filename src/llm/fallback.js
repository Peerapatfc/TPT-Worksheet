// Free-tier fallback: when Groq's daily token quota (TPD) is spent, or one request
// is bigger than its per-minute limit (413), waiting does not help, so the same
// request goes to Cloudflare Workers AI gpt-oss-120b (free 10k neurons/day,
// OpenAI-compatible endpoint).

/** True for a Groq 429 that says the DAILY token quota is gone (a per-minute 429 is left to withRetry). Pure. */
export function isDailyQuota(err) {
  return err?.status === 429 && /per day|\bTPD\b|daily/i.test(err.message ?? '')
}

export const cloudflareConfigured = (env = process.env) =>
  !!(env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_API_TOKEN)

/**
 * Request params rewritten for Workers AI. Its endpoint ignores a forced
 * `tool_choice` object and honors 'required' only sometimes (verified live: plain
 * text came back), so a forced tool call becomes `response_format: json_schema`
 * built from the tool's parameters, which returned schema-valid JSON every time.
 * Any earlier tool-call turns in the history are flattened to plain text because
 * the tools are no longer declared. The model id gets the `@cf/` prefix. Pure.
 */
export function toCloudflareParams(params) {
  const out = { ...params }
  if (typeof out.model === 'string' && !out.model.startsWith('@cf/')) out.model = `@cf/${out.model}`
  const forced = out.tool_choice && typeof out.tool_choice === 'object' ? out.tools?.find(t => t.function?.name === out.tool_choice.function?.name) : null
  if (forced) {
    delete out.tools
    delete out.tool_choice
    out.response_format = { type: 'json_schema', json_schema: { name: forced.function.name, schema: forced.function.parameters } }
    out.messages = flattenToolHistory(out.messages ?? [])
  }
  return out
}

/** Assistant tool_calls → their JSON as content; tool results → user messages. Pure. */
export function flattenToolHistory(messages) {
  return messages.map(m => {
    if (m.role === 'assistant' && m.tool_calls?.length) {
      return { role: 'assistant', content: m.tool_calls.map(tc => tc.function.arguments).join('\n') }
    }
    if (m.role === 'tool') return { role: 'user', content: m.content }
    return m
  })
}

/**
 * Re-shape a json_schema answer as the forced tool call the caller expects, so
 * callTool and the brainstorm loop can parse `tool_calls[0].function.arguments`
 * unchanged. Left untouched when the content is not a JSON object. Mutates and returns result.
 */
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

/**
 * Wrap an OpenAI-compatible client so chat.completions.create falls back to the
 * secondary client on a daily-quota 429 or a 413. Only that one method is wrapped — the
 * only one the Groq call sites use. Pure apart from the injected clients.
 */
export function withDailyQuotaFallback(primary, getSecondary, { enabled = cloudflareConfigured, warn = console.warn } = {}) {
  return {
    chat: {
      completions: {
        create: async (params, options) => {
          try {
            return await primary.chat.completions.create(params, options)
          } catch (err) {
            const tooLarge = err?.status === 413
            if (!(tooLarge || isDailyQuota(err)) || !enabled()) throw err
            warn(`Groq ${tooLarge ? 'request too large for its per-minute limit' : 'daily token quota reached'} — falling back to Cloudflare Workers AI`)
            const cfParams = toCloudflareParams(params)
            const result = await getSecondary().chat.completions.create(cfParams, options)
            // Tag who answered (cost + review note), like groq-fallback.js does for Gemini.
            if (result && typeof result === 'object' && result.servedBy === undefined) {
              Object.defineProperty(result, 'servedBy', { value: cfParams.model, enumerable: false })
            }
            const forcedName = params.tool_choice && typeof params.tool_choice === 'object' ? params.tool_choice.function?.name : null
            return forcedName ? asToolCallResult(result, forcedName) : result
          }
        },
        // Keep the Gemini-fallback hook (groq-fallback.js) reachable through this wrapper.
        ...(primary.chat?.completions?.createOnGemini ? { createOnGemini: (...a) => primary.chat.completions.createOnGemini(...a) } : {}),
      },
    },
  }
}
