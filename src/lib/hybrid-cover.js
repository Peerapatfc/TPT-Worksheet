// Hybrid cover: FLUX (Cloudflare Workers AI, free) draws a text-free colour
// illustration; code draws the title, subtitle, name line, grade pill and frame
// (svg-templates.js hybridCoverSvg) so cover text is always spelled exactly.
import sharp from 'sharp'
import { generateIllustration, hasCloudflareCreds } from '../llm/flux.js'
import { hybridCoverSvg, marketingCoverSvg, renderSvg } from './svg-templates.js'
import { motifBlock, themeMotif, palette } from './layout/decor.js'
import { addReviewNote } from './review-notes.js'
import { NO_TEXT, textFreeSubject, topicObjects } from './flux-subject.js'

export const ILLUSTRATION_STYLE = "cute flat-color children's book illustration, bright colors, clean outlines, white background, vignette composition centered on white"
export const MAX_PROMPT_CHARS = 900

/** COVER_RENDERER=hybrid and Cloudflare credentials present. Pure. */
export const useHybridCover = (env = process.env) =>
  String(env.COVER_RENDERER ?? '').trim().toLowerCase() === 'hybrid' && hasCloudflareCreds(env)

// Phrases about printed text, typography or page layout — the template owns those.
const TEXT_WORDS = 'titles?|headings?|headers?|header bars?|subtitles?|text|lettering|typography|fonts?|words?|letters?|captions?|labels?|banners?|name(?: and date)? lines?|date lines?|signature|logo'
const TEXT_PHRASE = new RegExp(`(?:\\b(?:with|featuring|showing|including|include|includes|and|plus)\\s+)?(?:\\b(?:a|an|the)\\s+)?(?:\\b(?:large|big|bold|bright|decorative|colorful|colourful|fun|playful|centered|clear|cartoon|simple|student|students')\\s+)*\\b(?:${TEXT_WORDS})\\b(?:(?!\\s(?:and|with|plus)\\s+(?:a|an|the|some|two|three|four|five)\\b)[^,.;:!?])*`, 'gi')
const LAYOUT_PHRASE = /(?:\b(?:with|and|around|along|surrounding|framing|in)\s+)?(?:\b(?:a|an|the)\s+)?(?:\b(?:thick|thin|decorative|colorful|solid|thematic)\s+)*\b(?:borders?|frames?|margins?)\b[^,.;:!?]*/gi
const PAGE_WORDS = /\b(?:(?:a|an|the)\s+)?(?:(?:bright|colorful|colourful|fun|engaging|cheerful|vibrant|professional)\s+)*(?:cover page|cover|title page|page|worksheets?|printables?)\b(?:\s+(?:with|featuring|showing|that shows|of))?/gi
const POSITION = /\b(?:at|on|across|along|in) the (?:very )?(?:top|bottom|center|centre|middle|left|right)(?: of the (?:page|cover))?\b/gi
// Quoted strings are almost always the set title or other printed words.
const QUOTED = /"[^"]*"|“[^”]*”|‘[^’]*’|(^|[\s(:])'[^']{2,}?'(?=[\s.,;:)!?]|$)/g
const DROP_SENTENCE = /\b(?:questions?|answers?|exercises?|students? (?:write|fill)|blank)\b/i

function tidy(s) {
  return s
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/([,;:])(?:\s*[,;:])+/g, '$1')
    .replace(/^(?:[\s,;:.\-–—]|\b(?:and|with|plus)\b)+|[\s,;:\-–—]+$/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

/** Remove quoted strings and text/typography, border, page-word and position phrases from a prompt fragment. Pure. */
export const stripPrintedText = (s) =>
  tidy(String(s ?? '').replace(QUOTED, '$1').replace(TEXT_PHRASE, '').replace(LAYOUT_PHRASE, '').replace(POSITION, '').replace(PAGE_WORDS, ''))

/**
 * Turn the cover page's imagePrompt (brainstorm names the exact subjects to draw)
 * into the subject part of a FLUX prompt: quoted titles, text/typography, border,
 * page-layout and position phrases are removed. Falls back to the topic when
 * nothing usable is left. Pure — exported for unit testing.
 */
export function coverSubjects(plan) {
  const cover = plan.pages?.find(p => p.type === 'cover')
  const raw = String(cover?.imagePrompt ?? '').replace(QUOTED, '$1')
  const sentences = raw.split(/(?<=[.!?;])\s+/)
    .filter(s => !DROP_SENTENCE.test(s))
    .map(s => tidy(s.replace(TEXT_PHRASE, '').replace(LAYOUT_PHRASE, '').replace(POSITION, '').replace(PAGE_WORDS, '')))
    .filter(s => /[a-z]{3}/i.test(s))
    .map(s => (/[.!?]$/.test(s) ? s : `${s}.`))
  // No chalkboards, signs, books or equations: FLUX writes on them ("2₄ = 2").
  const subjects = textFreeSubject(tidy(sentences.join(' ')))
  if (subjects.length >= 15) return subjects
  const objects = topicObjects(plan.setTitle, plan.subject)
  if (objects) return `a cheerful scene of ${objects}`
  const topic = [plan.subject, plan.setTitle].filter(Boolean).join(': ')
  return `a cheerful scene of children's book characters and objects about ${topic || 'learning'}`
}

/** Full FLUX prompt: style + subjects + no-text guard, capped at MAX_PROMPT_CHARS on a word boundary. Pure. */
export function buildIllustrationPrompt(plan) {
  const head = `${ILLUSTRATION_STYLE}, ${NO_TEXT}. `
  const tail = `. ${NO_TEXT}`
  const budget = MAX_PROMPT_CHARS - head.length - tail.length
  let subjects = coverSubjects(plan).replace(/[.\s]+$/, '')
  if (subjects.length > budget) subjects = subjects.slice(0, budget).replace(/\s+\S*$/, '').replace(/[,;:\s]+$/, '')
  return `${head}${subjects}${tail}`
}

/** Cover subtitle drawn under the title. Pure. */
export const coverSubtitle = (plan) => plan.subject ? `${plan.subject} Worksheets & Activities` : 'Printable Worksheets & Activities'

const FRAME_SCAN = 0.25 // a frame is at most this share of the image from each edge
const FRAME_PAD = 4
/**
 * The inside of a frame FLUX drew around the picture, as an extract box, or null
 * when the picture is not framed. From an edge, a side is framed when — after an
 * optional near-white margin — a band of mostly non-white rows/columns (the frame)
 * is followed by a mostly near-white one (the canvas), all within FRAME_SCAN of
 * the edge. Framed = at least 3 sides (FLUX's frame may run off one edge); a
 * full-bleed scene or a plain white-background picture → null.
 * `data` is raw RGB(A) with `channels` per pixel. Pure — exported for unit testing.
 */
export function frameInset(data, W, H, channels = 3) {
  const light = (x, y) => { const i = (y * W + x) * channels; return Math.min(data[i], data[i + 1], data[i + 2]) > 215 }
  const rowLight = (y) => { let n = 0; const x0 = Math.floor(W / 4), x1 = Math.ceil(W * 3 / 4); for (let x = x0; x < x1; x++) if (light(x, y)) n++; return n / (x1 - x0) }
  const colLight = (x) => { let n = 0; const y0 = Math.floor(H / 4), y1 = Math.ceil(H * 3 / 4); for (let y = y0; y < y1; y++) if (light(x, y)) n++; return n / (y1 - y0) }
  const minBand = Math.max(3, Math.round(Math.min(W, H) * 0.01))
  // Position of the canvas's first row/column on this side, or -1 (no frame).
  const scan = (from, step, limit, fn) => {
    let band = 0
    for (let k = 0, p = from; k < limit; k++, p += step) {
      const v = fn(p)
      if (v < 0.4) band++
      else if (v > 0.6 && band >= minBand) return p
      else if (v > 0.6) band = 0
    }
    return -1
  }
  const top = scan(0, 1, Math.floor(H * FRAME_SCAN), rowLight)
  const bottom = scan(H - 1, -1, Math.floor(H * FRAME_SCAN), rowLight)
  const left = scan(0, 1, Math.floor(W * FRAME_SCAN), colLight)
  const right = scan(W - 1, -1, Math.floor(W * FRAME_SCAN), colLight)
  if ([top, bottom, left, right].filter(p => p === -1).length > 1) return null
  const t = top === -1 ? 0 : top + FRAME_PAD
  const l = left === -1 ? 0 : left + FRAME_PAD
  const b = bottom === -1 ? H - 1 : bottom - FRAME_PAD
  const r = right === -1 ? W - 1 : right - FRAME_PAD
  const box = { left: l, top: t, width: r - l + 1, height: b - t + 1 }
  return box.width > W / 3 && box.height > H / 3 ? box : null
}

/**
 * Prepare a raw FLUX image for compositing: crop the bottom 7% (FLUX hallucinates
 * watermark text there), turn near-white into transparency (soft ramp), fade the
 * bottom edge so the crop line never shows, then trim empty margins.
 * @returns {Promise<{ png: Buffer, width: number, height: number }>}
 */
export async function prepareIllustration(raw) {
  const meta = await sharp(raw).metadata()
  // FLUX sometimes draws a picture frame (wooden border) with a fake signature just
  // inside it — above the bottom-7% crop. Crop to the frame's inside first.
  const full = await sharp(raw).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const box = frameInset(full.data, full.info.width, full.info.height, full.info.channels)
    ?? { left: 0, top: 0, width: meta.width, height: meta.height }
  const height = Math.floor(box.height * 0.93)
  const { data, info } = await sharp(raw)
    .extract({ left: box.left, top: box.top, width: box.width, height })
    .ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const W = info.width
  const H = info.height
  // Only near-white connected to the image edge is background: white subjects
  // (polar bear, snow, clouds) enclosed by outlines stay opaque.
  const light = (p) => Math.min(data[p * 4], data[p * 4 + 1], data[p * 4 + 2]) > 215
  const bg = new Uint8Array(W * H)
  const stack = []
  const seed = (p) => { if (!bg[p] && light(p)) { bg[p] = 1; stack.push(p) } }
  for (let x = 0; x < W; x++) { seed(x); seed((H - 1) * W + x) }
  for (let y = 0; y < H; y++) { seed(y * W); seed(y * W + W - 1) }
  while (stack.length) {
    const p = stack.pop()
    const x = p % W
    if (x > 0) seed(p - 1)
    if (x < W - 1) seed(p + 1)
    if (p >= W) seed(p - W)
    if (p < (H - 1) * W) seed(p + W)
  }
  const fadeFrom = Math.floor(H * 0.9)
  for (let i = 0; i < data.length; i += 4) {
    const m = Math.min(data[i], data[i + 1], data[i + 2])
    let a = !bg[i / 4] ? 255 : m >= 245 ? 0 : Math.round(255 * (245 - m) / 30)
    const row = Math.floor(i / 4 / W)
    if (row > fadeFrom) a = Math.round(a * (info.height - row) / (info.height - fadeFrom))
    data[i + 3] = a
  }
  const png = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
    .trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 1 })
    .png().toBuffer()
  const out = await sharp(png).metadata()
  return { png, width: out.width, height: out.height }
}

// One cover illustration per plan object and generator: the cover page and the
// hybrid-only marketing cover (run in parallel) share a single FLUX call; a
// failure is shared too, so a broken prompt costs one call.
const coverArt = new WeakMap()

/**
 * The plan's prepared cover illustration ({ href, width, height }), generated once
 * per plan + generator. Rejects on any FLUX/compositing failure.
 */
export function coverIllustration(plan, { generate = generateIllustration } = {}) {
  const hit = coverArt.get(plan)
  if (hit?.generate === generate) return hit.promise
  const promise = (async () => {
    const ill = await prepareIllustration(await generate(buildIllustrationPrompt(plan)))
    return { href: `data:image/png;base64,${ill.png.toString('base64')}`, width: ill.width, height: ill.height }
  })()
  coverArt.set(plan, { generate, promise })
  return promise
}

const coverOpts = (plan) => ({
  title: plan.setTitle,
  subtitle: coverSubtitle(plan),
  gradeLabel: plan.gradeLevel,
  pageCount: plan.pageCount,
  color: plan.themeColor,
})

/** Code-drawn theme motifs filling an illustration slot (no-illustration covers). Pure. */
export const motifDecor = (plan) => (slot) => {
  const side = Math.min(slot.w, slot.h)
  return motifBlock(themeMotif(plan), slot.x + (slot.w - side * 1.2) / 2, slot.y + (slot.h - side) / 2, side * 1.2, side, palette(plan.themeColor))
}

/**
 * Render the cover page PNG (1024×1536). `generate` is injectable for tests.
 * Throws on any FLUX/compositing failure — the caller falls back (gpt-image-2, or
 * the text-only cover in PAGE_RENDERER=hybrid-only).
 */
export async function renderHybridCover(plan, { generate = generateIllustration } = {}) {
  const illustration = await coverIllustration(plan, { generate })
  return renderSvg(hybridCoverSvg({ ...coverOpts(plan), illustration }))
}

/**
 * Text-only cover (PAGE_RENDERER=hybrid-only fallback when FLUX is unavailable or
 * fails): the same code-drawn frame, title, subtitle, name line and pill, with theme
 * motifs in the illustration slot. Pure code — never throws for valid plan text.
 */
export const renderTextCover = (plan) => renderSvg(hybridCoverSvg({ ...coverOpts(plan), decor: motifDecor(plan) }))

/**
 * Square marketing cover (1024×1024) for PAGE_RENDERER=hybrid-only: code-drawn title,
 * grade/subject line and banner around the set's cover illustration (shared FLUX
 * call, see coverIllustration). Without Cloudflare credentials, or if FLUX fails,
 * it is drawn with theme motifs instead and a `fallback` review note is recorded.
 * Never calls OpenAI. Deps injectable for tests.
 * @returns {Promise<{ buffer: Buffer, illustrated: boolean }>}
 */
export async function renderMarketingCover(plan, { env = process.env, generate = generateIllustration } = {}) {
  const topic = String(plan.tptListing?.title ?? plan.setTitle ?? '').split('|')[0].trim() || plan.setTitle
  const base = { title: topic, subtitle: [plan.gradeLevel, plan.subject].filter(Boolean).join(' | '), color: plan.themeColor }
  let illustration = null
  if (hasCloudflareCreds(env) || generate !== generateIllustration) {
    try {
      illustration = await coverIllustration(plan, { generate })
    } catch (err) {
      console.warn(`Marketing cover illustration failed (${err.message}) — drawing theme motifs instead`)
      addReviewNote('fallback', `Marketing cover illustration failed (${err.message}); drawn with theme motifs`)
    }
  }
  const buffer = await renderSvg(marketingCoverSvg({ ...base, illustration, decor: motifDecor(plan) }))
  return { buffer, illustrated: !!illustration }
}
