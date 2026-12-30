# Listing a set on TPT

The single reference for creating (or fixing) a TPT product from a pipeline set. Used by hand and by the
daily review task (Claude in Chrome). Everything below was done on real listings on 2026-10-14/15 unless
it is under **Not tested**. The form can change; if a label here no longer matches, trust the page.

Inputs come from the set's Drive folder: `tpt-listing.txt` (title, description, keywords, price, subject
areas, tags, duration, standards), the color set PDF (`{slug}-complete-set-color.pdf`), `{slug}-preview.pdf`
and `marketing-cover.png` / `marketing-whats-included.png` / `marketing-benefits.png`.

## Rules for an automated run

- Ask the user in chat before clicking **Submit** — it publishes a product — and ask whether the listing
  should be Active or a draft. If the user already approved Submit and the Active/draft choice in the
  request that started the run, do not ask again.
- If TPT shows a login page (the session expires between runs or mid-run), stop and report; the user logs
  in, then the run resumes. Never type or look for passwords and never bypass captchas.
- Check `My-Products` first so a set is not listed twice.
- **Do not list a set that is primarily AI-made** (which is what the pipeline outputs) until the user has
  substantially rewritten and designed it. Approving or proofreading it is not enough. See
  [AI policy](#ai-policy-in-force-since-2026-11-19).

## Static answers (same for every set)

| Field | Value |
|-------|-------|
| Product type | Digital Download (`My-Products/New-Item` → "Digital Download") |
| Format | `PDF` + `Image` |
| Tax Code | `Digital books sold to an end user with rights for permanent use` (pick it **before** the prices, see below) |
| Subject Area | Leaf nodes only — category headers (Art, English Language Arts, Math, Science, Social Studies, …) are not selectable. Seen so far: Arithmetic, Basic Operations, Biology, Earth Sciences, Environment, General Science, Graphing, Music, Physics, U.S. History. "Other (Math)" exists — type `Other` and pick the one under the right category |
| Answer Key | Included |
| Copyright | Leave the default attestation ("original work") as is — only if the set passes the [AI policy](#ai-policy-in-force-since-2026-11-19) |

## Per-set fields (from `tpt-listing.txt`)

- **Title** and **Description** in `tpt-listing.txt` are AI drafts: the user must write their own versions first
  (TPT bans titles and descriptions pasted from AI).
- **Title** — the user's version (pattern `{Topic} {Type} | {Grade} | No Prep …`, under 80 chars).
- **Description** — the user's description text, then a blank line (Enter, Enter) and a short "What's Included" list
  with `•` bullets (page counts, answer key pages, question count). Plain text; the editor is a rich-text box.
- **Price** — the suggested price; used so far: $3.00 (13–19 pages) and $3.50 (18 pages).
- **Multiple Licenses** — TPT auto-fills it (2.70 for $3.00, 3.15 for $3.50, 4.95 for a $5.50 bundle) and
  may overwrite it whenever other price/tax fields change. Set it **after** the tax code, then re-check
  right before Submit. Used: price − $0.50 (e.g. $3.50 → 3.00).
- **Grade Level** — up to four; judge by the actual content difficulty, not just the pipeline's grade.
- **Subject Area** — up to three leaves; **Tags** — up to six (from `TPT_TAGS` in
  `src/config/tpt-taxonomy.js`; e.g. Autumn/Halloween under Theme → Seasonal, Worksheets, Activities,
  Independent Work Packet, Homework).
- **Teaching Duration** — nearest option; there are no ranges, so "45-60 minutes" → `1 Hour`. Options seen:
  N/A, 30/40/45/50/55 Minutes, 1 Hour, 90 Minutes, 2 Hours, 3 Hours, 2 Days, … **Number of Pages** — total
  pages. **Answer Key** — `Included` (options: N/A, Included, Not Included, Included with Rubric, Rubric
  Only, Does Not Apply). Teaching Duration and Answer Key are custom dropdowns: `form_input` fails on
  them ("DIV is not a supported form input"), so click the dropdown and click the option (Number of Pages
  accepts `form_input`).
- **Education Standards** — only when `tpt-listing.txt` lists codes. Math/ELA → "Select CCSS": tab (Math)
  → grade (the select lists `Kindergarten`, `1` … `12`) → domain → tick each code → Done. Science →
  A reliable way: `form_input` on the grade select (value `3` for grade 3) and on the domain select (e.g.
  `3006` Measurement and Data, `3007` Number and Operations in Base Ten), click each code's checkbox, and
  check the "Selected Standards" box on the right before Done. Science →
  "Select NGSS": grade, then the domain the code belongs to (e.g. `3-LS2-1` Ecosystems, `3-LS1-1` From
  Molecules to Organisms, `3-LS4-3` Biological Evolution). Other subjects: leave empty; the description
  must then not claim alignment (the pipeline strips those claims).

## Files and thumbnails

- **Downloadable file** — upload the color set. The pipeline now embeds JPEG, so it is ~4 MB. The browser
  upload tool takes about 10 MB **per call**: upload the file and the preview in separate calls, and for an
  older or very long set over ~9 MB build a smaller JPEG-embedded copy. The file name is shown to buyers —
  buyers should see `{slug}-complete-set.pdf` (without `-color`). The Drive/local color file is named
  `{slug}-complete-set-color.pdf` (local copies may be `tpt-color.pdf`), so copy it to
  `{slug}-complete-set.pdf` before uploading. `find` can label the Downloadable File input as "Video
  Resource on TPT…" (file input index 0) — check which input you are filling.
- **Product Previews** — `{slug}-preview.pdf` (cover + 3 pages, PREVIEW watermark).
- **Thumbnails** — choose **Upload thumbnails now**, then upload `marketing-cover.png` as Main Cover and the
  other two as optional thumbnails (≤ 4 MB each). Find the real `type=file` inputs with the page's find/read
  tools; clicking the slot labels does not work. "Auto generate" previews plain page crops from the PDF (not used for any listing so far).
- The page first auto-generates thumbnails and the layout shifts when they finish, so a click on "Upload
  thumbnails now" made before that lands on the wrong spot. Take a screenshot (or use `find`) after the
  uploads, then select the radio. The thumbnail inputs are labelled "Main Cover" / "Thumbnail (Optional)".
- Wait for every progress bar to finish before Submit. If an upload call reports a lost connection, look at
  the page first — it may have worked; retry once, with a smaller file if it was the preview/PDF.

## Form quirks

- **Format dropdown**: type `Image`, click the option, then press Escape and click an empty area. Extra
  clicks while the list is open add unwanted formats (a stray "Prezi" was added once).
- **Subject/Tag boxes**: type to filter, click the option; the list closes after each pick. Re-click the
  box before each tag (it wraps to a second line after four tags, so the position moves) and press Escape
  after the last one — the list reopens fully expanded.
- **Tax Code** is a custom dropdown: click it and pick "Digital books sold to an end user with rights for
  permanent use"; set it before the price (see Multiple Licenses above).
- **Coordinates shift** when the viewport size changes between runs — locate fields by label/ref, not by
  remembered pixels.
- **Product Status**: "Make Listing Active" is ticked by default. Un-tick it to save a draft. The first
  activation emails followers who opted in; new products can take up to an hour to show in the store.

## After Submit

Open the product page TPT redirects to (`/Product/<Title-Slug>-<id>`) and confirm title, price, grade,
subject, page count, answer key and the three thumbnails; its "Highlights" section shows most fields at once. To fix a live listing: `My-Products` → Edit (`/itemsDigital/editNext/<id>`); to
replace the file click its ✖ and upload again. "Notify Buyers" (edit only) messages people who already
bought — leave it off unless the user says so.

## Bundles (done 2026-12-01: Sound bundle 18581576, Holiday Math bundle 18581742)

- Flow: `My-Products/New-Item` → "Bundle of Resources" → "Create a New Bundle" → `/My-Products/New/Bundle-Next`.
  "Select resources to include" opens a search modal; tick each product (tick order = display order) → Done.
- **List Price is locked to the sum** of the products. Put the bundle price in **Discount Price** (TPT
  pre-fills a 10% discount). Used so far: ~20% off ($7.00 → $5.50, $7.50 → $5.99).
- Pick the Tax Code first, then the price; TPT auto-sets Multiple Licenses (e.g. 4.95, 5.39) — correct it to
  price − $0.50. Grade is a checkbox group (check what the components use); Subject/Tags/Format work as in
  the Digital Download form. Optional: Number of Pages (sum), Answer Key, Education Standards (left empty).
- There is no main-file upload (Preview, Video Preview and Bonus File are optional). Thumbnails default to
  "Upload thumbnails later", which leaves a generic file icon — choose **Upload thumbnails now** and upload a
  cover to "Main Cover" (hidden file input; find it with `find`). A 1500×1500 PNG (~1.7 MB) takes ~25 s.
  TPT cannot reuse the component products' covers.
- Cover (made free with sharp + SVG): blue header with the title, red "BUNDLE" ribbon, two tilted cover cards
  (component `marketing-cover.png` from their Drive folders; if missing, the cover page image), bottom bar
  "Grade N | 2 Resources | N Pages | Answer Keys Included". Check the render for clipped ribbon/text.
- Only bundle products that are Active. Check that components' themes/grades match the bundle title
  (a "Holiday" bundle containing a Thanksgiving set, or a grade checkbox one component lacks).
- Add or replace the cover later: `My-Products` → Edit (`/itemsBundle/editNext/<id>`; the form takes ~4 s
  to load and `get_page_text` is empty until then) → radio "Upload thumbnails now" (`data[Item][generate_thumbnail]`
  value 2) → upload to "Main Cover" → Submit. Leave "Notify Buyers" off; followers are only emailed on
  the first activation.

## Promotions pages (read-only notes, verified 2026-11-06)

- `/Throw-a-Sale`: the "Automatically add a 20% discount during TPT-wide sales" switch has the accessibility
  label "Not opt-in" **whatever its state**. Read the real state from its colour (blue = on) or
  `aria-checked`; it was already on, and clicking it would turn it off.
- `/Dashboard`, `/Dashboard/Traffic` and `/Dashboard/Product-Insights` are readable with `get_page_text`
  after a few seconds' wait; `/discounts` lists active/upcoming discounts.

## Etsy

Each set folder also has `etsy-listing.txt` (`src/lib/etsy-listing.js`): a ≤140-char title, 13 tags of ≤20
chars, price, a parent/homeschool description and a checklist. It is derived from the TPT plan with no API
call. Not tested on a real Etsy listing: the limits above and Etsy's AI-disclosure ("Creativity Standards")
field are from memory — check Etsy's current rules when listing. Upload the same color PDF and marketing PNGs.

Etsy's own Creativity Standards page could not be fetched (403); the points above rest on news and seller
blogs: AI-made items are labelled "Designed by" the seller (not "Made by"), and the use of AI should be stated
in the listing.

## Selling outside TPT (checked 2026-11-10 in the TPT Help Center)

- **Basic Seller** may sell elsewhere, but TPT buyers must not pay a higher price than elsewhere, and a
  resource sold on TPT must not be free elsewhere. **Exclusive Seller** ($59.95/yr) may not sell digital
  educational resources (worksheets included) off TPT — do not join Exclusive if the set is also on Etsy.
- A resource may not link buyers to another sales channel (no Etsy links inside the PDF), and each resource
  is listed once on TPT. Content Guidelines also say the work must be "your original authorship".

## AI policy (in force since 2026-11-19)

Read 2026-12-30: [What is TPT's AI Policy?](https://help.teacherspayteachers.com/hc/en-us/articles/55755257048340-What-is-TPT-s-AI-Policy)
and [AI Policy FAQs](https://help.teacherspayteachers.com/hc/en-us/articles/55755918029204-AI-Policy-FAQs).
TPT says it may change; re-read both before listing.

Applies to new **and existing** listings: files, covers, thumbnails, previews, banners, titles and
descriptions. The instructional design, content and voice must be the seller's own.

| Allowed | Not allowed |
|---------|-------------|
| AI for brainstorming, research, outlining | Resources entirely or primarily AI-generated |
| AI copy editing of your own writing | AI text with little or no editing |
| AI images that support an original resource you designed | Covers or thumbnails that are entirely AI-generated |
| AI borders and small graphics; photo cleanup, background removal, resizing | Titles and descriptions pasted from AI |
| | Unedited AI translations; large volumes of low-effort AI resources |

- **TPT's self-check** — if either answer is yes, the resource is not ready: would a reasonable person
  conclude it was primarily AI-generated? Could another educator easily make something of equal value with AI?
- **Review alone is not listed as enough.** TPT gives no percentage for "substantially edited"; if unsure,
  ask TPT support.
- **Enforcement** — internal tools and buyer reports flag resources, people decide. TPT normally emails first
  and gives time to fix; it may remove resources, and close stores in egregious cases (e.g. many mass-produced
  AI resources). Decisions can be appealed.
- **Disclosure** — TPT will require disclosing select AI use in the future; not required yet.
- **This pipeline** — AI writes the questions, titles and descriptions, so its sets do not pass as they are
  (our reading, not a TPT ruling). Use a set as an outline: the user writes the questions, listing text and
  cover; AI may check answers and copy-edit.

## Not tested

- The "Google Drive" product type (`My-Products/New/Online-Resource`) — it was opened once and abandoned;
  whether it accepts the TPT-folder PDFs has not been checked.
- TPT's AI policy in practice — how much rewriting is enough, and whether the listing form now has a
  disclosure field (there was none when last checked).
- Large (21+ page) sets — expected size ~7–9 MB.
