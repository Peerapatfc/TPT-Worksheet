import { describe, it, expect } from 'vitest'
import sharp from 'sharp'
import { frameInset, prepareIllustration } from '../src/lib/hybrid-cover.js'
import { buildPageIllustrationPrompt, buildColoringPrompt } from '../src/lib/illustrations.js'
import { NO_TEXT } from '../src/lib/flux-subject.js'

// A FLUX-like picture: white canvas with a coloured blob, optionally inside a
// wooden frame (the 11-29 p3 art had one, with a fake signature inside it).
async function picture({ frame = 0, signature = false, margin = 0 } = {}) {
  const W = 400, H = 400
  const parts = [
    `<rect width="${W}" height="${H}" fill="#ffffff"/>`,
    `<rect x="${margin}" y="${margin}" width="${W - 2 * margin}" height="${H - 2 * margin}" fill="#e7b46a"/>`,
    `<rect x="${frame}" y="${frame}" width="${W - 2 * frame}" height="${H - 2 * frame}" fill="#ffffff"/>`,
    '<circle cx="200" cy="190" r="70" fill="#c0392b"/>',
  ]
  if (signature) parts.push(`<rect x="300" y="${H - frame - 22}" width="60" height="8" fill="#333333"/>`)
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${parts.join('')}</svg>`)).png().toBuffer()
}
const rawOf = async (buf) => sharp(buf).raw().toBuffer({ resolveWithObject: true })

describe('A: framed FLUX output', () => {
  it('frameInset finds the inside of a drawn frame', async () => {
    const { data, info } = await rawOf(await picture({ frame: 30 }))
    const box = frameInset(data, info.width, info.height, info.channels)
    expect(box).not.toBeNull()
    expect(box.left).toBeGreaterThanOrEqual(30)
    expect(box.top).toBeGreaterThanOrEqual(30)
    expect(box.left + box.width).toBeLessThanOrEqual(370)
    expect(box.top + box.height).toBeLessThanOrEqual(370)
  })

  it('frameInset finds a frame drawn inside a white margin (as on 11-29 p3)', async () => {
    const { data, info } = await rawOf(await picture({ frame: 40, margin: 12 }))
    const box = frameInset(data, info.width, info.height, info.channels)
    expect(box).not.toBeNull()
    expect(box.top).toBeGreaterThanOrEqual(40)
    expect(box.top + box.height).toBeLessThanOrEqual(360)
  })

  it('frameInset leaves an unframed (white-edged) picture alone', async () => {
    const { data, info } = await rawOf(await picture({ frame: 0 }))
    expect(frameInset(data, info.width, info.height, info.channels)).toBeNull()
  })

  it('frameInset leaves a full-bleed coloured scene alone (no white inside the edges)', async () => {
    const buf = await sharp({ create: { width: 200, height: 200, channels: 3, background: '#7fb3d5' } }).png().toBuffer()
    const { data, info } = await rawOf(buf)
    expect(frameInset(data, info.width, info.height, info.channels)).toBeNull()
  })

  it('prepareIllustration drops the frame and the signature sitting just inside it', async () => {
    const ill = await prepareIllustration(await picture({ frame: 30, signature: true }))
    // Only the red blob remains after trimming: no frame colour, no dark signature.
    const { data, info } = await sharp(ill.png).raw().toBuffer({ resolveWithObject: true })
    let frameish = 0, dark = 0
    for (let i = 0; i < data.length; i += info.channels) {
      if (data[i + 3] < 128) continue
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]]
      if (r > 200 && g > 150 && g < 200 && b < 130) frameish++
      if (r < 80 && g < 80 && b < 80) dark++
    }
    expect(frameish).toBe(0)
    expect(dark).toBe(0)
    expect(ill.width).toBeLessThanOrEqual(150)
  })

  it('page and colouring prompts ask for no frame / border / signature and no "vignette"', () => {
    for (const p of [buildPageIllustrationPrompt('acorns and oak leaves'), buildColoringPrompt('a squirrel')]) {
      expect(p).toMatch(/no frame/)
      expect(p).toMatch(/no border/)
      expect(p).not.toMatch(/vignette/)
      expect(p.length).toBeLessThanOrEqual(900)
    }
    expect(NO_TEXT).toMatch(/no signature/)
    expect(NO_TEXT).toMatch(/no watermark/)
  })
})
