import {build} from 'esbuild'
import {readFileSync, readdirSync, writeFileSync} from 'node:fs'

// WKWebView file URLs and Android assets cannot fetch font data from a CDN.
const pdfData = {}
const notices = []
for (const dir of ['cmaps', 'standard_fonts']) {
  const root = 'node_modules/pdfjs-dist/' + dir
  for (const name of readdirSync(root).sort()) {
    const bytes = readFileSync(root + '/' + name)
    if (name.startsWith('LICENSE')) notices.push('PDF.js ' + dir + '/' + name + '\n' + bytes)
    else pdfData[name] = bytes.toString('base64')
  }
}

const result = await build({
  entryPoints: ['convert.js'],
  outfile: 'bundle.js',
  target: ['safari16', 'chrome100'],
  platform: 'browser',
  bundle: true,
  minify: true,
  metafile: true,
  legalComments: 'eof',
  define: {'import.meta.url': 'location.href', PDF_RESOURCES: JSON.stringify(pdfData)}
})

const packages = new Set()
for (const input of Object.keys(result.metafile.inputs)) {
  const match = input.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)/)
  if (match) packages.add(match[1])
}
for (const root of [...packages].sort()) {
  const pkg = JSON.parse(readFileSync(root + '/package.json', 'utf8'))
  const name = readdirSync(root).find(file => /^licen[cs]e(\..*)?$/i.test(file))
  if (!name) throw Error('Missing license: ' + root)
  notices.push(pkg.name + ' ' + pkg.version + '\n' + readFileSync(root + '/' + name, 'utf8'))
}
writeFileSync('LICENSES.txt', notices.map(text => text.trim()).join('\n\n----------\n\n') + '\n')
