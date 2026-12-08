// Etsy listing text, derived from the same plan as the TPT listing — no API call.
// Etsy limits: title 140 chars, 13 tags of at most 20 chars each.

export const ETSY_TITLE_MAX = 140
export const ETSY_TAG_MAX = 20
export const ETSY_TAG_COUNT = 13

const TITLE_SUFFIXES = [
  'Printable Worksheets',
  'Homeschool',
  'Instant Download PDF',
  'Answer Key Included',
  'No Prep',
]

const FILLER_TAGS = [
  'printable worksheet',
  'homeschool',
  'instant download',
  'digital download',
  'pdf worksheet',
  'kids activity',
  'no prep',
  'answer key',
  'learning printable',
]

/** First segments of a TPT title ("Topic Worksheets | Grade 3 | ...") → topic and grade. */
function splitTitle(title) {
  const [topic = '', grade = ''] = title.split('|').map(s => s.trim())
  return { topic: topic || title.trim(), grade }
}

export function buildEtsyTitle(tptTitle) {
  const { topic, grade } = splitTitle(tptTitle)
  let title = grade ? `${topic} | ${grade}` : topic
  for (const suffix of TITLE_SUFFIXES) {
    const next = `${title} | ${suffix}`
    if (next.length > ETSY_TITLE_MAX) break
    title = next
  }
  return title.slice(0, ETSY_TITLE_MAX)
}

export function buildEtsyTags(plan) {
  const { keywords = [], tags = [], subjectAreas = [] } = plan.tptListing
  const candidates = [
    ...keywords,
    ...subjectAreas,
    plan.gradeLevel ? `${plan.gradeLevel} worksheet` : '',
    ...FILLER_TAGS,
    ...tags,
  ]
  const seen = new Set()
  const result = []
  for (const raw of candidates) {
    const tag = String(raw ?? '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()
    if (!tag || tag.length > ETSY_TAG_MAX || seen.has(tag)) continue
    seen.add(tag)
    result.push(tag)
    if (result.length === ETSY_TAG_COUNT) break
  }
  return result
}

export function buildEtsyListingText(plan, { worksheetCount, answerKeyCount, totalQuestions }) {
  const l = plan.tptListing
  return [
    `TITLE (${buildEtsyTitle(l.title).length}/${ETSY_TITLE_MAX}): ${buildEtsyTitle(l.title)}`,
    '',
    `TAGS (${buildEtsyTags(plan).length}/${ETSY_TAG_COUNT}, each ≤ ${ETSY_TAG_MAX} chars):`,
    buildEtsyTags(plan).join(', '),
    '',
    `PRICE: $${l.suggestedPrice.toFixed(2)}`,
    '',
    'DESCRIPTION:',
    l.description,
    '',
    "WHAT'S INCLUDED:",
    `  • ${worksheetCount} printable worksheet/activity pages`,
    `  • ${answerKeyCount} answer key page(s)`,
    `  • ${plan.pageCount} pages in total, one PDF file`,
    ...(totalQuestions > 0 ? [`  • ${totalQuestions}+ practice questions`] : []),
    '',
    'HOW IT WORKS:',
    '  • Instant digital download — no physical item is shipped',
    '  • Print at home or at a print shop, then use again and again with your own children or students',
    '  • Pages are A4; choose "fit to page" to print on US Letter paper',
    '',
    'LISTING CHECKLIST (do by hand on Etsy):',
    '  • Type: Digital; upload the color PDF (rename without "-color") and use marketing-*.png as photos',
    '  • Creativity Standards: label "Designed by" the seller and state in the first lines of the description that AI tools helped create the artwork',
    '  • Do not link to Etsy inside a PDF that is also sold on TPT; do not join TPT Exclusive',
    '  • Check the price against the TPT listing',
  ].join('\n')
}
