#!/usr/bin/env node
'use strict'

// Builds a single standalone HTML file for the landing:
// - keeps the normal document/head/body structure for local preview
// - keeps every landing node inside <div id="landing-ofertas-component">
// - inlines the local CSS (plus the page's own <style> blocks) in one
//   minified <style> tag, minified with clean-css
// - inlines script.js in one minified <script> tag, minified with terser
// - with --embed-data, also inlines data.json so the HTML needs no companion
//   files at all (used for Back_Urgency.html)
// - removes the external stylesheet/script references
//
// Usage: node tools/build-standalone.js [output.html] [--embed-data]
//
// Source files are read only; they are never rewritten.

const fs = require('fs')
const path = require('path')
const CleanCSS = require('clean-css')
const terser = require('terser')

const LANDING_DIR = path.resolve(__dirname, '..')
const SOURCE_HTML = path.join(LANDING_DIR, 'index.html')
const SOURCE_CSS = path.join(LANDING_DIR, 'style.css')
const SOURCE_JS = path.join(LANDING_DIR, 'script.js')
const SOURCE_DATA = path.join(LANDING_DIR, 'data.json')
const DEFAULT_OUTPUT = path.join(
   LANDING_DIR,
   'dist',
   'landing-ofertas.html',
)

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
   const outputArg = args.find((arg) => !arg.startsWith('--'))
   const outputPath = path.resolve(outputArg || DEFAULT_OUTPUT)
   const html = fs.readFileSync(SOURCE_HTML, 'utf8')
   const css = fs.readFileSync(SOURCE_CSS, 'utf8')
   const js = fs.readFileSync(SOURCE_JS, 'utf8')

   const head = /<head[^>]*>([\s\S]*?)<\/head>/i.exec(html)
   if (!head) throw new Error('<head> not found in index.html')

   const wrapper = findWrapper(html)
   const inlineStyles = []
   let inner = wrapper.inner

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
      const data = JSON.parse(fs.readFileSync(SOURCE_DATA, 'utf8'))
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
         `${dataScript}<script>${minifiedJs.replace(/<\/script/gi, '<\\/script')}</script>`,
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
