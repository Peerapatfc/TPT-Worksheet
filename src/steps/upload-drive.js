import { google } from 'googleapis'
import { createHash, randomUUID } from 'crypto'
import { Readable } from 'stream'
import { slugify } from '../lib/slugify.js'
import { buildEtsyListingText } from '../lib/etsy-listing.js'

function getAuth() {
  const auth = new google.auth.OAuth2(
    process.env.GOOGLE_OAUTH_CLIENT_ID,
    process.env.GOOGLE_OAUTH_CLIENT_SECRET,
  )
  auth.setCredentials({ refresh_token: process.env.GOOGLE_OAUTH_REFRESH_TOKEN })
  return auth
}

function getDrive() {
  return google.drive({ version: 'v3', auth: getAuth() })
}

export async function checkGoogleToken() {
  const auth = getAuth()
  try {
    await auth.getAccessToken()
    console.log('Google OAuth token: valid')
  } catch (err) {
    const isRevoked = err.message?.includes('invalid_grant') || err.response?.data?.error === 'invalid_grant'
    throw new Error(
      isRevoked
        ? 'Google OAuth refresh token expired or revoked. Re-run get-refresh-token.js and update GOOGLE_OAUTH_REFRESH_TOKEN secret.'
        : `Google OAuth token check failed: ${err.message}`
    )
  }
}

async function createFolder(drive, name, parentId) {
  const res = await drive.files.create({
    requestBody: {
      name,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parentId],
    },
    fields: 'id, webViewLink',
  })
  return res.data
}

async function uploadBuffer(drive, buffer, filename, mimeType, folderId) {
  const res = await drive.files.create({
    requestBody: {
      name: filename,
      parents: [folderId],
    },
    media: {
      mimeType,
      body: Readable.from(buffer),
    },
    fields: 'id, webViewLink',
  })
  return res.data
}

export async function uploadDrive(plan, pages, combinedPdfBuffer, colorCombinedPdfBuffer, previewPdfBuffer, runDate, marketingSlides = []) {
  const drive = getDrive()
  const parentId = process.env.GOOGLE_DRIVE_FOLDER_ID
  const setSlug = `${slugify(plan.setTitle, 50)}-${randomUUID().slice(0, 8)}`
  const folderName = `${runDate}_${setSlug}`

  const folder = await createFolder(drive, folderName, parentId)
  const folderId = folder.id
  // Per-page PNG/PDF files are no longer uploaded — only the combined PDFs,
  // preview, marketing slides, listing text and metadata are used.

  for (const slide of marketingSlides) {
    await uploadBuffer(drive, slide.buffer, `${slide.filename}.png`, 'image/png', folderId)
    console.log(`Uploaded ${slide.filename}.png`)
  }

  const metadata = {
    setTitle: plan.setTitle,
    subject: plan.subject,
    gradeLevel: plan.gradeLevel,
    pageCount: plan.pageCount,
    runDate,
    generatedAt: new Date().toISOString(),
    pages: pages.map(p => ({
      filename: p.filename,
      type: p.type,
      sha256: createHash('sha256').update(p.buffer).digest('hex'),
    })),
    tptListing: plan.tptListing,
    driveFolder: folder.webViewLink,
  }

  await uploadBuffer(
    drive,
    Buffer.from(JSON.stringify(metadata, null, 2)),
    'metadata.json',
    'application/json',
    folderId,
  )

  const standards = plan.educationStandards
  const standardsLines = standards?.framework && standards?.codes?.length
    ? ['', `EDUCATION STANDARDS (${standards.framework}):`, ...standards.codes.map(c => `  ${c}`)]
    : ['', 'EDUCATION STANDARDS: N/A (not Math, ELA, or Science)']

  const worksheetPages = plan.pages.filter(p => p.type === 'worksheet' || p.type === 'activity')
  const answerKeyPages = plan.pages.filter(p => p.type === 'answer_key')
  const totalQuestions = worksheetPages.reduce((sum, p) => sum + (p.content?.questions?.length ?? 0), 0)

  const tptText = [
    `TITLE: ${plan.tptListing.title}`,
    '',
    `DESCRIPTION:\n${plan.tptListing.description}`,
    '',
    `KEYWORDS: ${plan.tptListing.keywords.join(', ')}`,
    '',
    `SUBJECT AREAS: ${plan.tptListing.subjectAreas.join(', ')}`,
    '',
    `TAGS: ${plan.tptListing.tags.join(', ')}`,
    '',
    `SUGGESTED PRICE: $${plan.tptListing.suggestedPrice.toFixed(2)}`,
    '',
    `GRADE LEVEL: ${plan.gradeLevel}`,
    `SUBJECT: ${plan.subject}`,
    `FORMAT: PDF | No Prep | Print & Go | Answer Key Included`,
    `PAGES: ${plan.pageCount} (includes answer key)`,
    `ANSWER KEY: Yes`,
    `TEACHING DURATION: ${plan.tptListing.teachingDuration}`,
    '',
    `WHAT'S INCLUDED:`,
    `  • ${worksheetPages.length} No-Prep Worksheet/Activity Pages`,
    `  • ${answerKeyPages.length} Answer Key Page(s)`,
    `  • ${plan.pageCount} Total Pages`,
    ...(totalQuestions > 0 ? [`  • ${totalQuestions}+ Practice Problems/Questions`] : []),
    `  • PDF Format — Print & Go, No Prep Needed`,
    `  • Answer Key Included for All Pages`,
    ...standardsLines,
  ].join('\n')

  await uploadBuffer(drive, Buffer.from(tptText), 'tpt-listing.txt', 'text/plain', folderId)

  const etsyText = buildEtsyListingText(plan, {
    worksheetCount: worksheetPages.length,
    answerKeyCount: answerKeyPages.length,
    totalQuestions,
  })
  await uploadBuffer(drive, Buffer.from(etsyText), 'etsy-listing.txt', 'text/plain', folderId)

  const slug = slugify(plan.setTitle, 50)
  const combinedFilename = `${slug}-complete-set.pdf`
  const colorCombinedFilename = `${slug}-complete-set-color.pdf`
  const previewFilename = `${slug}-preview.pdf`

  await Promise.all([
    uploadBuffer(drive, combinedPdfBuffer, combinedFilename, 'application/pdf', folderId),
    uploadBuffer(drive, colorCombinedPdfBuffer, colorCombinedFilename, 'application/pdf', folderId),
    uploadBuffer(drive, previewPdfBuffer, previewFilename, 'application/pdf', folderId),
  ])
  console.log(`Uploaded combined PDFs (grayscale + color + preview)`)

  // The TPT folder gets only what is listed: the color set (product file) and
  // the preview. The grayscale set stays in the assets folder above.
  const tptRootId = process.env.GOOGLE_DRIVE_TPT_FOLDER_ID
  if (tptRootId) {
    const tptSubfolder = await createFolder(drive, folderName, tptRootId)
    await Promise.all([
      uploadBuffer(drive, colorCombinedPdfBuffer, colorCombinedFilename, 'application/pdf', tptSubfolder.id),
      uploadBuffer(drive, previewPdfBuffer, previewFilename, 'application/pdf', tptSubfolder.id),
    ])
    console.log(`Uploaded color set + preview PDFs to TPT subfolder: ${folderName}`)
  }

  return { link: folder.webViewLink, folderId }
}
