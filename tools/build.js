#!/usr/bin/env node
'use strict'

// Builds one campaign from the shared source in src/.
//
// Usage:
//   node tools/build.js base
//   npm run build -- base
//
// Output: dist/<campaign>/{index.html,style.css,script.js}
//
// Campaign-specific markup is injected into the src/index.html placeholders:
//   <!-- BANNERS ... -->        -> <picture> blocks from campaign.banners
//   <nav data-menu>...</nav>    -> text menu (empty) or image menu buttons
//
// The campaign config is also injected as window.__LANDING_CONFIG__ so the
// shared script can read dataUrl, menu items, states and flags.

const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const SRC_DIR = path.join(ROOT, 'src')
const CAMPAIGNS_DIR = path.join(ROOT, 'campaigns')
const DIST_DIR = path.join(ROOT, 'dist')

const SOURCE_HTML = path.join(SRC_DIR, 'index.html')
const SOURCE_CSS = path.join(SRC_DIR, 'style.css')
const SOURCE_JS = path.join(SRC_DIR, 'script.js')

function fail(message) {
   console.error(`Build failed: ${message}`)
   process.exit(1)
}

function readJson(file) {
   try {
      return JSON.parse(fs.readFileSync(file, 'utf8'))
   } catch (error) {
      fail(`cannot read ${path.relative(ROOT, file)} (${error.message})`)
   }
}

function escapeHtml(value) {
   return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
}

function renderBanners(banners) {
   return banners
      .map(
         (banner) => `<picture>
            <source
               media="(min-width: 768px)"
               srcset="${escapeHtml(banner.desktop)}" />
            <img
               class="banner"
               src="${escapeHtml(banner.mobile)}"
               alt="${escapeHtml(banner.alt || '')}"
               loading="eager"
               fetchpriority="high"
               decoding="async" />
         </picture>`,
      )
      .join('\n         ')
}

function renderImageMenu(menu) {
   const parts = []

   if (menu.cta) {
      parts.push(`               <a
                  class="category-menu__cta"
                  href="${escapeHtml(menu.cta.href)}"
                  target="_blank"
                  rel="noopener noreferrer"
                  >${escapeHtml(menu.cta.label)}</a
               >`)
   }

   menu.items.forEach((item) => {
      // Items without an image (e.g. text-menu-only categories) have no
      // button in image mode, but still count as valid categories.
      if (!item.image) return
      const selected = item.default ? ' category-menu__img--selected' : ''
      parts.push(`               <img
                  class="category-menu__img${selected}"
                  data-category="${escapeHtml(item.key)}"
                  src="${escapeHtml(item.image)}"
                  alt="${escapeHtml(item.label)}"
                  role="button"
                  tabindex="0" />`)
   })

   return parts.join('\n')
}

function renderMenu(menu) {
   if (menu.mode === 'text') return ''
   if (menu.mode === 'images') return renderImageMenu(menu)
   fail(`unknown menu.mode "${menu.mode}" (expected "text" or "images")`)
}

function validateCampaign(campaign, id) {
   if (!campaign || typeof campaign !== 'object')
      fail('campaign.json must contain an object')

   if (campaign.id !== id)
      fail(`campaign.id "${campaign.id}" does not match folder "${id}"`)

   if (!campaign.menu || !Array.isArray(campaign.menu.items))
      fail('campaign.menu.items must be an array')

   if (!['text', 'images'].includes(campaign.menu.mode))
      fail('campaign.menu.mode must be "text" or "images"')

   if (!Array.isArray(campaign.banners)) fail('campaign.banners must be an array')

   campaign.banners.forEach((banner, index) => {
      if (!banner.desktop || !banner.mobile)
         fail(`banners[${index}] needs desktop and mobile URLs`)
   })

   campaign.menu.items.forEach((item, index) => {
      if (!item.key || !item.label)
         fail(`menu.items[${index}] needs key and label`)
      if (campaign.menu.mode === 'images' && 'image' in item && !item.image)
         fail(`menu.items[${index}] image is empty`)
   })
}

function build(id) {
   const campaignFile = path.join(CAMPAIGNS_DIR, id, 'campaign.json')
   if (!fs.existsSync(campaignFile))
      fail(`campaign "${id}" not found at ${path.relative(ROOT, campaignFile)}`)

   const campaign = readJson(campaignFile)
   validateCampaign(campaign, id)

   let html = fs.readFileSync(SOURCE_HTML, 'utf8')
   const css = fs.readFileSync(SOURCE_CSS, 'utf8')
   const js = fs.readFileSync(SOURCE_JS, 'utf8')

   const mode = campaign.menu.mode
   const flags = campaign.flags || {}

   // 1. Mark the nav with the mode that drives its CSS.
   html = html.replace(
      /(<nav\b[^>]*\bclass=")([^"]*)(")/,
      (_, start, classes, end) => `${start}${classes} nav--${mode}${end}`,
   )

   // 2. Replace the menu placeholder content and drop its template comment.
   html = html.replace(
      /\n[ \t]*<!--\s*CATEGORY_MENU:[\s\S]*?-->/,
      '',
   )
   const menuHtml = renderMenu(campaign.menu)
   html = html.replace(
      /(<nav\b[^>]*\bdata-menu\b[^>]*>)([\s\S]*?)(<\/nav>)/,
      (_, open, _inner, close) =>
         menuHtml ? `${open}\n${menuHtml}\n            ${close}` : `${open}${close}`,
   )

   // 3. Replace the banner placeholder comment.
   const bannerHtml = renderBanners(campaign.banners)
   html = html.replace(
      /\n[ \t]*<!--\s*BANNERS:[\s\S]*?-->/,
      bannerHtml ? `\n         ${bannerHtml}` : '',
   )

   // 4. Campaigns can opt out of the shared back-to-top button.
   if (flags.backToTop === false) {
      html = html.replace(
         /\n\s*<button\b[^>]*\bclass="back-to-top"[\s\S]*?<\/button>/,
         '',
      )
   }

   // 5. Inject the campaign config before the shared script.
   const configJson = JSON.stringify(campaign).replace(/</g, '\\u003c')
   const scriptTag = '<script src="./script.js"></script>'
   if (!html.includes(scriptTag)) fail('script.js tag not found in src/index.html')
   html = html.replace(
      scriptTag,
      `<script>window.__LANDING_CONFIG__ = ${configJson}</script>\n         ${scriptTag}`,
   )

   // 6. Append the campaign override stylesheet when present.
   const overridesFile = path.join(CAMPAIGNS_DIR, id, 'overrides.css')
   const outputCss = fs.existsSync(overridesFile)
      ? `${css}\n\n/* ===== campaigns/${id}/overrides.css ===== */\n${fs.readFileSync(overridesFile, 'utf8')}`
      : css

   const outputDir = path.join(DIST_DIR, id)
   fs.mkdirSync(outputDir, { recursive: true })
   fs.writeFileSync(path.join(outputDir, 'index.html'), html)
   fs.writeFileSync(path.join(outputDir, 'style.css'), outputCss)
   fs.writeFileSync(path.join(outputDir, 'script.js'), js)

   // Local staging catalog, when the campaign has one. The generated page can
   // then be previewed with ?data=./data.json.
   const stagingData = path.join(ROOT, 'staging', id, 'data.json')
   if (fs.existsSync(stagingData)) {
      fs.copyFileSync(stagingData, path.join(outputDir, 'data.json'))
   }

   console.log(`Built ${id} -> ${path.relative(ROOT, outputDir)}`)
   console.log(
      `  menu: ${mode} (${campaign.menu.items.length} items), banners: ${campaign.banners.length}`,
   )
   console.log(
      `  css: ${(Buffer.byteLength(outputCss) / 1024).toFixed(1)} KB, js: ${(Buffer.byteLength(js) / 1024).toFixed(1)} KB`,
   )
}

const id = process.argv[2]
if (!id) fail('missing campaign id (usage: npm run build -- base)')
build(id)
