import OpenAI from 'openai'
import { withDailyQuotaFallback } from './fallback.js'

// Lazy singletons so the API keys are read from the environment at first use
// (after dotenv has loaded), not at module-import time.
let _openai
let _groq
let _cloudflare
let _groqFallback

/** OpenAI client (reads OPENAI_API_KEY from env). Used for brainstorm, vision QA, and images. */
export function openai() {
  return (_openai ??= new OpenAI())
}

/** Groq client (OpenAI-compatible endpoint). Used for text content generation. */
export function groq() {
  return (_groq ??= new OpenAI({
    baseURL: 'https://api.groq.com/openai/v1',
    apiKey: process.env.GROQ_API_KEY,
  }))
}

/** Cloudflare Workers AI client (OpenAI-compatible endpoint). Free 10k neurons/day. */
export function cloudflare() {
  return (_cloudflare ??= new OpenAI({
    baseURL: `https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/ai/v1`,
    apiKey: process.env.CLOUDFLARE_API_TOKEN,
  }))
}

/**
 * Groq with a Cloudflare fallback for a spent daily quota. For plain/tool-call
 * generation only — not for market-check, whose browser_search tool is Groq-only.
 */
export function groqWithFallback() {
  return (_groqFallback ??= withDailyQuotaFallback(groq(), cloudflare))
}
