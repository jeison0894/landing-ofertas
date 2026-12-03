#!/usr/bin/env node
'use strict'

// Builds a single standalone HTML file from an already-built campaign:
// - keeps the normal document/head/body structure for local preview
// - keeps every landing node inside <div id="landing-ofertas-component">
// - inlines the campaign CSS (plus the page's own <style> blocks) in one
//   minified <style> tag, minified with clean-css
// - inlines the campaign script in one minified <script> tag, minified with
//   terser, preserving the injected window.__LANDING_CONFIG__
// - with --embed-data, also inlines data.json so the HTML needs no companion
//   files at all
// - removes the external stylesheet/script references
//
// Usage: node tools/build-standalone.js <campaign> [output.html] [--embed-data]
//
// Reads dist/<campaign>/{index.html,style.css,script.js,data.json}.
// Source files are read only; they are never rewritten.

const fs = require('fs')
const path = require('path')
const CleanCSS = require('clean-css')
const terser = require('terser')

const WRAPPER_ID = 'landing-ofertas-component'

// ---------------------------------------------------------------------------
// CSS
// ---------------------------------------------------------------------------
function minifyCss(source) {
   // Level 1 only: whitespace/comments removal and value optimisation, without
   // reordering or merging rules, so the cascade stays exactly as authored.
   const result = new CleanCSS({
      level: 1,
      rebase: false,
      returnPromise: false,
   }).minify(source)

   if (result.errors.length > 0)
      throw new Error(`CSS minification failed: ${result.errors.join('; ')}`)

   for (const warning of result.warnings) console.warn(`CSS warning: ${warning}`)

   return result.styles
}

// ---------------------------------------------------------------------------
// JavaScript
// ---------------------------------------------------------------------------
async function minifyJs(source) {
   const result = await terser.minify(source, {
      compress: true,
      mangle: true,
      format: {
         // Escapes "</script" so the code can live inside an inline tag.
         inline_script: true,
         comments: false,
      },
   })

   if (result.error) throw result.error
   if (typeof result.code !== 'string')
      throw new Error('JS minification produced no output')

   return result.code
}

// ---------------------------------------------------------------------------
// HTML assembly
// ---------------------------------------------------------------------------
function findWrapper(html) {
   const openTag = new RegExp(
      `<div\\b[^>]*\\bid\\s*=\\s*["']${WRAPPER_ID}["'][^>]*>`,
      'i',
   ).exec(html)

   if (!openTag)
      throw new Error(`Wrapper #${WRAPPER_ID} not found in index.html`)

   const contentStart = openTag.index + openTag[0].length
   const divTag = /<div\b[^>]*>|<\/div\s*>/gi
   divTag.lastIndex = contentStart
   let depth = 1
   let match

   while ((match = divTag.exec(html))) {
      if (/^<\/div/i.test(match[0])) depth -= 1
      else depth += 1

      if (depth === 0) {
         return {
            openTag: openTag[0],
            inner: html.slice(contentStart, match.index),
         }
      }
   }

   throw new Error(`Closing tag for #${WRAPPER_ID} not found`)
}

async function build() {
   const args = process.argv.slice(2)
   const embedData = args.includes('--embed-data')
   const positional = args.filter((arg) => !arg.startsWith('--'))
   const campaignId = positional[0]

   if (!campaignId)
      throw new Error(
         'Uso: node tools/build-standalone.js <campaña> [salida.html] [--embed-data]',
      )

   const landingDir = path.join(__dirname, '..', 'dist', campaignId)
   const sourceHtml = path.join(landingDir, 'index.html')
   const sourceCss = path.join(landingDir, 'style.css')
   const sourceJs = path.join(landingDir, 'script.js')
   const sourceData = path.join(landingDir, 'data.json')
   const defaultOutput = path.join(landingDir, `landing-${campaignId}.html`)
   const outputPath = path.resolve(positional[1] || defaultOutput)

   const html = fs.readFileSync(sourceHtml, 'utf8')
   const css = fs.readFileSync(sourceCss, 'utf8')
   const js = fs.readFileSync(sourceJs, 'utf8')

   const head = /<head[^>]*>([\s\S]*?)<\/head>/i.exec(html)
   if (!head) throw new Error('<head> not found in index.html')

   const wrapper = findWrapper(html)
   const inlineStyles = []
   let inner = wrapper.inner

   // The campaign config is injected by tools/build.js. Keep it out of the
   // inline-script cleanup below so it can be embedded with the main script.
   const configMatch =
      /<script>window\.__LANDING_CONFIG__ = [\s\S]*?<\/script>/.exec(inner)
   const configScript = configMatch ? configMatch[0] : ''
   if (configMatch) inner = inner.replace(configMatch[0], '')

   // The page's own <style> blocks are merged with the local stylesheet so all
   // CSS ends up in a single minified <style> tag inside the wrapper.
   inner = inner.replace(
      /<style\b[^>]*>([\s\S]*?)<\/style>/gi,
      (_, content) => {
         inlineStyles.push(content)
         return ''
      },
   )

   // Remove the external stylesheet: its local source is style.css.
   inner = inner.replace(
      /<link\b[^>]*\brel\s*=\s*["']stylesheet["'][^>]*>/gi,
      '',
   )

   // Drop inline scripts that depend on the removed external stylesheet (the
   // FOUC helper). The landing script itself is embedded below.
   inner = inner.replace(
      /<script\b(?![^>]*\bsrc\s*=)[^>]*>[\s\S]*?<\/script>/gi,
      '',
   )

   const externalScript =
      /<script\b[^>]*\bsrc\s*=\s*["'][^"']*script\.js["'][^>]*>[\s\S]*?<\/script>/i

   if (!externalScript.test(inner))
      throw new Error('External landing script tag not found in index.html')

   const minifiedJs = await minifyJs(js)
   const minifiedCss = minifyCss(css + '\n' + inlineStyles.join('\n'))

   let dataScript = ''
   let productCount = 0
   if (embedData) {
      const data = JSON.parse(fs.readFileSync(sourceData, 'utf8'))
      if (!Array.isArray(data))
         throw new Error('data.json must contain a product array')

      productCount = data.length
      // "<" is escaped so no value can accidentally close the inline tag.
      const dataLiteral = JSON.stringify(data).replace(/</g, '\\u003c')
      dataScript = `<script>window.__LANDING_PRODUCTS__=${dataLiteral}</script>`
   }

   inner = inner.replace(
      externalScript,
      () =>
         `${configScript}${dataScript}<script>${minifiedJs.replace(/<\/script/gi, '<\\/script')}</script>`,
   )

   // Inline styles first so the page's own rules still win the cascade.
   inner = `<style>${minifiedCss}</style>${inner}`

   const output = [
      '<!DOCTYPE html>',
      '<html lang="es">',
      '<head>',
      head[1].trim(),
      '</head>',
      '<body>',
      wrapper.openTag,
      inner.trim(),
      '</div>',
      '</body>',
      '</html>',
      '',
   ].join('\n')

   fs.mkdirSync(path.dirname(outputPath), { recursive: true })
   fs.writeFileSync(outputPath, output)

   console.log(`Standalone landing written to ${outputPath}`)
   console.log(`  HTML: ${Buffer.byteLength(output)} bytes`)
   console.log(`  CSS:  ${Buffer.byteLength(minifiedCss)} bytes`)
   console.log(`  JS:   ${Buffer.byteLength(minifiedJs)} bytes`)
   if (embedData) console.log(`  Data: ${productCount} products embedded`)
}

build().catch((error) => {
   console.error(error.message)
   process.exit(1)
})
