// FLUX spot illustrations for hybrid worksheet/activity pages (PAGE_RENDERER=hybrid).
// Generalises the hybrid cover: a short subject is derived in code from the page's
// brainstorm imagePrompt (or the set/page titles), wrapped in a fixed style
// template, drawn by FLUX.1 schnell (Cloudflare Workers AI, free) and prepared like
// the cover art (bottom-7% crop, edge-connected near-white → transparent, trim).
// Illustrations are decorative only: no question ever depends on them.
import { generateIllustration } from '../llm/flux.js'
import { prepareIllustration, stripPrintedText, MAX_PROMPT_CHARS } from './hybrid-cover.js'
import { NO_TEXT, textFreeSubject, topicObjects } from './flux-subject.js'

export { NO_TEXT }
export const PAGE_ILLUSTRATION_STYLE = "cute flat-colour children's book illustration, bright colours, clean outlines, borderless, objects floating on a plain white background"
const DEFAULT_SUBJECT = 'cheerful school supplies: pencils, crayons and an apple'
const MAX_SUBJECT_WORDS = 14

// Phrases in a page imagePrompt that introduce what to draw as decoration.
const DECOR_PHRASE = /\b(?:decorated with|decorations? of|decorative|illustrated with|illustrations? of|clip ?art of|pictures? of|images? of|drawings? of|featuring|accented with|with (?:a |an |some )?(?:cute|cartoon|friendly|smiling|happy|playful|small|little)\b)\s*([^.;:!?]+)/i
// Things in a decoration phrase that are layout or printed content, not a subject.
const CUT_AT = /\s+(?:for students|so students|where students|that students|students|around (?:the )?(?:page|questions)|along|at the|in the (?:corner|margin|border)s?|on the (?:side|top|bottom))\b.*$/i
// Words that are about the worksheet or would make FLUX draw text/symbols.
const GENERIC = /\b(?:worksheets?|activit(?:y|ies)|printables?|practice|pages?|sets?|review|bundle|packet|unit|lessons?|grade\s*\w+|kindergarten|k-\d|no[- ]prep|fun|adventures?|exploring|explore|learning|learn|skills?|math|maths|addition|subtraction|multiplication|division|fractions?|numbers?|counting|count|equations?|problems?|word|words|families|family|cvc|phonics|spelling|vocabulary|reading|writing|sentences?|questions?|answers?|quiz|test|fill(?:-|\s)?in|blanks?|missing|complete|match(?:ing)?|write|label(?:ing)?|sort(?:ing)?|build|the|and|of|for|with|about|to|a|an|in|on|my|our|your|&|\+|-|=|equivalen(?:t|ce)|identify(?:ing)?|compar(?:e|ing|isons?)|simplify(?:ing)?|multiple|choice|challenge|models?|visual|strips?|lines?|shade|shading|picture|graphs?|order(?:ing)?|greater|less|than|equal|same|different|mixed|improper|introduction|intro|basics?|warm[- ]?up|assessment|mastery)\b/gi

const clean = (s) => String(s ?? '').replace(/[^\p{L}\p{N}\s'’-]/gu, ' ').replace(/\s+/g, ' ').trim()
const capWords = (s, n) => s.split(/\s+/).filter(Boolean).slice(0, n).join(' ')
const topicWords = (s) => clean(String(s ?? '').replace(GENERIC, ' ')).replace(/\b\d+\b/g, '').replace(/\s+/g, ' ').trim()

// Title words that name a topic, not a thing to draw (symmetry, patterns, …).
const ABSTRACT = /\b(?:symmetr\w*|patterns?|sequences?|rounding|estimat\w*|operations?|facts?|strateg\w*|daily|weekly|bundle|edition|combined|mixed|real|life|cycles?|properties|concepts?|vocabulary)\b/gi
const MODIFIER = /^(?:spring|summer|autumn|fall|winter|holiday|seasonal|back|first|new|happy|fun|super|great)$/i
const stem = (w) => w.toLowerCase().replace(/ves$/, 'f').replace(/ies$/, 'y').replace(/(?<!s)s$/, '')
const pluralOf = (w) => (/s$/i.test(w) ? w : /(?:[^f]f|fe)$/i.test(w) ? w.replace(/fe?$/i, 'ves') : /[^aeiou]y$/i.test(w) ? `${w.slice(0, -1)}ies` : `${w}s`)
const singularOf = (w) => (/[^aeiou]ves$/i.test(w) ? `${w.slice(0, -3)}f` : /[^aeiou]ies$/i.test(w) ? `${w.slice(0, -3)}y` : /[^s]s$/i.test(w) ? w.slice(0, -1) : w)

/**
 * The SET's concrete theme, the same subject for every page: the concrete words of
 * the set title ("Snowflake Symmetry and Shapes" → snowflake) or, for abstract
 * maths topics, topicObjects (fractions → pizza). Pure — exported for unit testing.
 * @returns {{ words: string[], variants: string[] } | null}
 */
export function setThemeSubject(plan) {
  const title = clean(textFreeSubject(topicWords(plan?.setTitle)))
  const all = title.replace(ABSTRACT, ' ').split(/\s+/).filter(w => w.length > 2 && !topicObjects(w) && !/^(?:grade|set|day|week)$/i.test(w)).slice(0, 3)
  // "Autumn Math Adventures" names no thing to draw: a season alone is not a theme.
  if (all.length && all.every(w => MODIFIER.test(w))) return null
  const words = all
  if (words.length) {
    const last = words.at(-1)
    const head = words.slice(0, -1).join(' ')
    const one = [head, singularOf(last)].filter(Boolean).join(' ').toLowerCase()
    const many = [head, pluralOf(singularOf(last))].filter(Boolean).join(' ').toLowerCase()
    return { words: words.map(stem), variants: [`a single ${one}`, `three ${many}`, `a pair of ${many}`, `${many} of different sizes`] }
  }
  const objects = topicObjects(plan?.setTitle, plan?.subject)
  if (!objects) return null
  return { words: objects.toLowerCase().split(/[^a-z]+/).filter(w => w.length > 3).map(stem), variants: [objects] }
}

/**
 * Short concrete subject for a page's spot illustration (≤ 10 words), anchored to
 * the set's theme so pages never drift to unrelated animals or people:
 * 0) the page's own illustrationSubject / imagePrompt decoration, only when it names
 *    a word of the set theme,
 * 1) a theme variant picked by page number (deterministic; few distinct prompts),
 * 2) topic words left in the page + set titles ("autumn leaf"),
 * 3) the set subject, or a generic school scene. Pure — exported for unit testing.
 */
export function pageIllustrationSubject(plan, page) {
  const theme = setThemeSubject(plan)
  const onTheme = (s) => !theme || s.toLowerCase().split(/[^a-z]+/).some(w => theme.words.includes(stem(w)))
  const own = clean(textFreeSubject(stripPrintedText(page?.content?.illustrationSubject ?? '')))
  if (/[a-z]{3}/i.test(own) && onTheme(own)) return capWords(own, MAX_SUBJECT_WORDS)
  const m = String(page?.imagePrompt ?? '').match(DECOR_PHRASE)
  if (m) {
    const s = clean(textFreeSubject(stripPrintedText(m[1].replace(CUT_AT, ''))))
    if (/[a-z]{3}/i.test(s) && onTheme(s)) return capWords(s, MAX_SUBJECT_WORDS)
  }
  if (theme) return theme.variants[Math.abs(Number(page?.pageNum) || 0) % theme.variants.length]
  const title = page?.content?.title || page?.title || ''
  // An abstract set topic (money, fractions, …) with no concrete title word: draw its
  // concrete objects. Page-title words ("find total value") read as printed text to FLUX
  // and came back as a chalkboard reading "HOLIDAS TOAL".
  const setObjects = topicObjects(plan?.setTitle, plan?.subject)
  if (setObjects) return setObjects
  const words = [...new Set(clean(textFreeSubject(`${topicWords(title)} ${topicWords(plan?.setTitle)}`)).toLowerCase().split(/\s+/).filter(w => w.length > 2))]
  if (words.length) return `${capWords(words.join(' '), 6)} themed objects`
  const objects = topicObjects(title, plan?.setTitle, plan?.subject)
  if (objects) return objects
  const subj = topicWords(plan?.subject)
  return subj ? `cheerful ${capWords(subj.toLowerCase(), 4)} classroom objects` : DEFAULT_SUBJECT
}

/**
 * Full FLUX prompt for a page spot illustration (style + subject). Pure.
 * Deliberately NO "no text / no equations / no chalkboard" directive: FLUX schnell does
 * not understand negation, and naming those things made it draw them (a chalkboard with
 * "2 + = ·+" in 2 of 4 piggy-bank images; 0 of 6 without the directive). Text is kept
 * out by the subject filter (`textFreeSubject`) instead.
 */
export function buildPageIllustrationPrompt(subject) {
  const head = `${PAGE_ILLUSTRATION_STYLE}, single isolated subject centred on plain white, no frame, no border. `
  const s = (textFreeSubject(subject) || DEFAULT_SUBJECT).replace(/[.\s]+$/, '').slice(0, MAX_PROMPT_CHARS - head.length)
  return `${head}${s}`
}

export const COLORING_STYLE = "black and white colouring page for children, thick clean black outlines, simple shapes, no shading, no grey, no colour fill, plain white background"

/** FLUX prompt for a full-page colouring (line-art) illustration (activity_art). Pure. */
export function buildColoringPrompt(subject) {
  const head = `${COLORING_STYLE}, single subject filling the image, no picture frame, no frame, no border, ${NO_TEXT}. `
  const tail = `. ${NO_TEXT}`
  const s = (textFreeSubject(subject) || 'a friendly cartoon animal').replace(/[.\s]+$/, '').slice(0, MAX_PROMPT_CHARS - head.length - tail.length)
  return `${head}${s}${tail}`
}

/** Generic text-free prompt in the same style, for a prompt FLUX keeps flagging as NSFW. Pure. */
export const safeFallbackPrompt = (prompt) => (String(prompt).startsWith(COLORING_STYLE) ? buildColoringPrompt('a friendly cartoon animal') : buildPageIllustrationPrompt(DEFAULT_SUBJECT))

const promptKey = (p) => String(p).toLowerCase().replace(/\s+/g, ' ').trim()

/**
 * Per-run illustration source: identical prompts are generated once (the promise
 * is cached, so concurrent pages share one call; a failure is cached too, so a
 * broken prompt costs one call per run), and at most `concurrency` FLUX calls run
 * at once (429/5xx retries happen inside generateIllustration via withRetry).
 * `generate`/`prepare` are injectable for tests.
 *
 * @returns {{ get(prompt: string): Promise<{ href: string, width: number, height: number }>, calls: () => number }}
 */
export function createIllustrationProvider({
  generate = (prompt) => generateIllustration(prompt, { bucket: 'page_illustration', fallbackPrompt: safeFallbackPrompt(prompt) }),
  prepare = prepareIllustration,
  concurrency = 2,
} = {}) {
  const cache = new Map()
  let active = 0
  let calls = 0
  const waiting = []
  const acquire = () => (active < Math.max(1, concurrency) ? (active++, Promise.resolve()) : new Promise(r => waiting.push(r)))
  const release = () => { const next = waiting.shift(); if (next) next(); else active-- }

  async function load(prompt) {
    await acquire()
    try {
      calls++
      const raw = await generate(prompt)
      const ill = await prepare(raw)
      return { href: `data:image/png;base64,${ill.png.toString('base64')}`, width: ill.width, height: ill.height }
    } finally {
      release()
    }
  }

  return {
    get(prompt) {
      const key = promptKey(prompt)
      if (!cache.has(key)) cache.set(key, load(prompt))
      return cache.get(key)
    },
    calls: () => calls,
  }
}
