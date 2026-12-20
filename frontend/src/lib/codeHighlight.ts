import { rpmSpecRanges } from './rpmSpecHighlight'
import { sedRanges } from './sedHighlight'
import { createLowlight } from 'lowlight'
import type { Root, RootContent } from 'hast'
import type { LanguageFn } from 'highlight.js'
import c from 'highlight.js/lib/languages/c'
import cpp from 'highlight.js/lib/languages/cpp'
import csharp from 'highlight.js/lib/languages/csharp'
import objectivec from 'highlight.js/lib/languages/objectivec'
import sql from 'highlight.js/lib/languages/sql'
import bash from 'highlight.js/lib/languages/bash'
import rust from 'highlight.js/lib/languages/rust'
import python from 'highlight.js/lib/languages/python'
import go from 'highlight.js/lib/languages/go'
import yaml from 'highlight.js/lib/languages/yaml'
import json from 'highlight.js/lib/languages/json'
import xml from 'highlight.js/lib/languages/xml'
import javascript from 'highlight.js/lib/languages/javascript'
import typescript from 'highlight.js/lib/languages/typescript'
import dockerfile from 'highlight.js/lib/languages/dockerfile'
import css from 'highlight.js/lib/languages/css'
import swift from 'highlight.js/lib/languages/swift'
import makefile from 'highlight.js/lib/languages/makefile'
import toml from 'highlight.js/lib/languages/ini'
import java from 'highlight.js/lib/languages/java'
import perl from 'highlight.js/lib/languages/perl'
import awk from 'highlight.js/lib/languages/awk'
import cmake from 'highlight.js/lib/languages/cmake'
import powershell from 'highlight.js/lib/languages/powershell'
import dos from 'highlight.js/lib/languages/dos'

// Use one lexical pass for Objective-C++ so comments and strings remain intact.
// Extend a fresh Objective-C definition with the pinned C++ keyword table.
// The original grammar still participates in automatic detection unchanged.
const objectivecpp: LanguageFn = hljs => {
  const base = objectivec(hljs)
  const objcWords = base.keywords
  const cppWords = cpp(hljs).keywords
  if (typeof objcWords !== 'object' || Array.isArray(objcWords) || !Array.isArray(objcWords.keyword) ||
      typeof cppWords !== 'object' || Array.isArray(cppWords) || !Array.isArray(cppWords.keyword)) return base
  return {
    ...base, name: 'Objective-C++', aliases: [],
    contains: [...base.contains, { scope: 'built_in', match: /\bstd::[a-zA-Z_]\w*/ }],
    keywords: { ...objcWords, keyword: [...objcWords.keyword, ...cppWords.keyword] },
  }
}

// Color the shared ignore-file syntax without trying to interpret a glob.
const ignore = () => ({
  contains: [
    { scope: 'comment', match: /^#[^\r\n]*/ },
    { scope: 'keyword', match: /^!/ },
    { match: /\\[^\r\n]/ },
    { scope: 'literal', match: /[*?]/ },
  ],
})

// Local, pinned grammars only. lowlight's public AST API preserves UTF-16 text offsets:
// https://github.com/wooorm/lowlight#lowlightHighlightlanguage-value-options
const grammars = { c, cpp, csharp, objectivec, sql, bash, rust, python, go, yaml, json, xml, javascript, typescript, dockerfile, css, swift, makefile }
// Keep opt-in grammars out of the automatic candidate set.
const lowlight = createLowlight({ ...grammars, objectivecpp, toml, java, perl, awk, cmake, powershell, dos, ignore })
const aliases: Record<string, string> = {
  'c++': 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', 'c#': 'csharp', cs: 'csharp',
  'objective-c': 'objectivec', objc: 'objectivec', 'obj-c': 'objectivec', m: 'objectivec',
  'objective-c++': 'objectivecpp', 'objc++': 'objectivecpp', 'obj-c++': 'objectivecpp', mm: 'objectivecpp',
  sh: 'bash', zsh: 'bash', shell: 'bash', rs: 'rust', py: 'python', golang: 'go', yml: 'yaml',
  js: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', html: 'xml', htm: 'xml', svg: 'xml', docker: 'dockerfile',
  mjs: 'javascript', jsonb: 'json', plist: 'xml', ps1: 'powershell', bat: 'dos', cmd: 'dos',
  gitignore: 'ignore', dockerignore: 'ignore', '.gitignore': 'ignore', '.dockerignore': 'ignore',
}
export const CODE_LIMIT = 4 * 1024
// Explicit Python, JSON and TOML are independently qualified for longer technical examples.
// Keep the conservative cap for other grammars (notably C++), and never enlarge auto work.
export const LONG_CODE_LIMIT = 16 * 1024
export const SQL_CODE_LIMIT = 128 * 1024
const TOML_CODE_LIMIT = 128 * 1024
const TOML_LINE_LIMIT = 4096
const TOML_MARKER_LIMIT = 8192
const TOML_SPAN_LIMIT = 12 * 1024
const EDITOR_TOML_SPAN_LIMIT = 4096
export const AUTO_LIMIT = 2 * 1024
export const DOCUMENT_CODE_BLOCK_LIMIT = 64
const FENCE_AUTO_BYTES = 8 * 1024
const FENCE_AUTO_ATTEMPTS = 8
const LINE_LIMIT = 2 * 1024
const DOCUMENT_LIMIT = 16 * 1024
const LONG_DOCUMENT_LIMIT = 32 * 1024
const SPAN_LIMIT = 4096
export interface CodeRange {
  from: number
  to: number
  className: string
  classPath?: readonly string[]
}
export interface CodeHighlight { language: string | null; ranges: readonly CodeRange[]; fallback?: boolean; fallbackReason?: string }
export const SQL_FALLBACK_NOTICE = 'SQL highlighting unavailable for this block; the original text is preserved.'
export const TOML_FALLBACK_NOTICE = 'TOML highlighting unavailable for this block; the original text is preserved.'
const plain: CodeHighlight = { language: null, ranges: [] }
const sqlFallback: CodeHighlight = { ...plain, fallback: true }
const tomlFallback: CodeHighlight = { language: 'toml', ranges: [], fallback: true }
const cache = new Map<string, CodeHighlight>()
let cacheSize = 0
const encoder = new TextEncoder()
const automaticGrammars = Object.keys(grammars)

function rangesFor(tree: Root, spanLimit: number, preserveClassHierarchy: boolean): CodeRange[] | null {
  const ranges: CodeRange[] = []
  let offset = 0
  const visit = (nodes: RootContent[], inherited: string[], classPath?: readonly string[]) => {
    for (const node of nodes) {
      if (ranges.length > spanLimit) return
      if (node.type === 'text') {
        const to = offset + node.value.length
        if (to > offset && inherited.length) {
          const range: CodeRange = { from: offset, to, className: inherited.join(' ') }
          if (classPath) range.classPath = classPath
          ranges.push(range)
        }
        offset = to
      } else if (node.type === 'element') {
        const classes = Array.isArray(node.properties.className) ? node.properties.className.filter((name): name is string => typeof name === 'string' && /^[\w-]+$/.test(name)) : []
        visit(node.children, [...inherited, ...classes], classPath && [...classPath, classes.join(' ')])
      }
    }
  }
  visit(tree.children, [], preserveClassHierarchy ? [] : undefined)
  return ranges.length > spanLimit ? null : ranges
}

export function codeLanguage(info: string) {
  const word = info.trim().split(/\s/, 1)[0].toLowerCase()
  return Object.hasOwn(aliases, word) ? aliases[word] : word
}
const longerGrammar = (language: string) => language === 'python' || language === 'json' || language === 'toml'
function linesWithinLimit(code: string, maxLines?: number) {
  const lines = code.split(/\r\n?|\n/, maxLines === undefined ? undefined : maxLines + 2)
  const count = lines.length - Number(lines[lines.length - 1] === '')
  return (maxLines === undefined || count <= maxLines) && !lines.some(line => line.length > LINE_LIMIT)
}

function tomlMarkerCount(code: string, limit: number): number | null {
  // Count possible grammar matches before Lowlight builds its token tree.
  // This also counts punctuation and words inside quoted values and comments.
  const marker = /[[\]{},="'#;$]|\b(?:\d|true\b|false\b|on\b|off\b|yes\b|no\b)/gi
  let count = 0
  while (marker.test(code)) {
    if (++count > limit) return null
  }
  return count
}

function fenceLexer(language: string) {
  if (language === 'sed') return sedRanges
  if (language === 'rpmspec') return rpmSpecRanges
}

function eligible(code: string, language: string, longer = longerGrammar(language)) {
  const limit = language === 'sql' ? SQL_CODE_LIMIT : longer ? LONG_CODE_LIMIT : language ? CODE_LIMIT : AUTO_LIMIT
  return code.length > 0 && code.length <= limit &&
    (!language || fenceLexer(language) || lowlight.registered(language)) &&
    linesWithinLimit(code)
}

export function highlightCode(code: string, info = ''): CodeHighlight {
  const language = codeLanguage(info)
  if (!eligible(code, language)) return language === 'sql' && code.length ? sqlFallback : plain
  return highlightEligibleCode(code, language, language === 'sql' ? 24 * 1024 : SPAN_LIMIT)
}

function highlightEligibleCode(code: string, language: string, spanLimit = SPAN_LIMIT,
  fallback = language === 'sql' ? sqlFallback : plain, preserveClassHierarchy = false): CodeHighlight {
  const key = (preserveClassHierarchy ? 'nested\0' : '') + spanLimit + '\0' + language + '\0' + (fallback.language ?? '') + '\0' + code
  const cached = cache.get(key)
  if (cached) { cache.delete(key); cache.set(key, cached); return cached }
  let result: CodeHighlight = plain
  try {
    let tree: Root | undefined
    const lex = fenceLexer(language)
    if (lex) {
      const ranges = lex(code, spanLimit)
      if (ranges && preserveClassHierarchy) {
        // A custom lexer emits flat tokens. RTF probes one style path per token.
        for (const range of ranges) range.classPath = [range.className]
      }
      result = ranges ? { language, ranges } : fallback
    } else if (language) tree = lowlight.highlight(language, code)
    else {
      // Relevance is a heuristic, not a language guarantee. Close/weak matches stay plain.
      // Comparing a fixed set gives a runner-up without relying on private emitter APIs.
      let candidate: Root | undefined
      let best = 0, second = 0
      for (const name of automaticGrammars) {
        const tree = lowlight.highlight(name, code)
        const relevance = tree.data?.relevance ?? 0
        if (relevance > best) {
          candidate = tree
          second = best
          best = relevance
        } else second = Math.max(second, relevance)
      }
      if (best >= 5 && best - second >= 2 && best >= second * 1.25) tree = candidate
    }
    if (tree) {
      const ranges = rangesFor(tree, spanLimit, preserveClassHierarchy)
      if (language || ranges?.length) {
        result = ranges === null && fallback.fallback ? fallback : { language: String(tree.data?.language ?? language), ranges: ranges ?? [] }
      }
    }
  } catch { result = fallback /* Keep all source as plain text. */ }
  cache.set(key, result); cacheSize += key.length
  while (cache.size > 128 || cacheSize > 512 * 1024) {
    const oldest = cache.keys().next().value!
    cache.delete(oldest); cacheSize -= oldest.length
  }
  return result
}

// New budget per document render/rebuild, including cache hits. No document writes.
export function createCodeHighlighter(enabled: boolean, surface: 'editor' | 'rendered' = 'editor', detectUnlabeledCodeFences = true) {
  let remaining = DOCUMENT_LIMIT, longerRemaining = LONG_DOCUMENT_LIMIT, blocks = DOCUMENT_CODE_BLOCK_LIMIT
  let legacyAutomatic = 4
  let fenceAttempts = FENCE_AUTO_ATTEMPTS, fenceBytes = FENCE_AUTO_BYTES
  let sqlRemaining = SQL_CODE_LIMIT
  let tomlRemaining = TOML_CODE_LIMIT
  let tomlMarkersRemaining = TOML_MARKER_LIMIT
  const tomlSpanLimit = surface === 'editor' ? EDITOR_TOML_SPAN_LIMIT : TOML_SPAN_LIMIT
  let tomlSpansRemaining = tomlSpanLimit
  return (code: string, info = '', kind: 'fence' | 'indented' = 'fence', projectDetectorInput?: () => string): CodeHighlight => {
    const language = codeLanguage(info)
    if (!enabled) return plain
    blocks--
    if (language === 'toml') {
      if (!code.length) return plain
      if (blocks < 0 || code.length > tomlRemaining || !tomlSpansRemaining ||
          !linesWithinLimit(code, TOML_LINE_LIMIT)) return tomlFallback
      const markers = tomlMarkerCount(code, tomlMarkersRemaining)
      if (markers === null) return tomlFallback
      tomlRemaining -= code.length
      tomlMarkersRemaining -= markers
      const result = highlightEligibleCode(code, language, tomlSpanLimit, tomlFallback)
      if (result.ranges.length > tomlSpansRemaining) return tomlFallback
      tomlSpansRemaining -= result.ranges.length
      return result
    }
    if (blocks < 0) return language === 'sql' && code.length ? sqlFallback : plain
    if (!language) {
      // Retain the old shared accounting for indented code and explicit blocks.
      // The fence preference and later attempts leave that accounting intact.
      const legacySlot = legacyAutomatic > 0 && code.length <= remaining && eligible(code, '')
      if (legacySlot) {
        legacyAutomatic--
        remaining -= code.length
      }
      if (kind === 'indented') return legacySlot ? highlightEligibleCode(code, language) : plain
      if (!detectUnlabeledCodeFences || fenceAttempts === 0 || fenceBytes === 0) return plain
      const detectorInput = projectDetectorInput?.() ?? code
      if (fenceBytes < detectorInput.length || detectorInput.length > AUTO_LIMIT || !detectorInput.trim()) return plain
      const bytes = encoder.encode(detectorInput).length
      if (bytes > AUTO_LIMIT || bytes > fenceBytes) return plain
      fenceAttempts--
      fenceBytes -= bytes
      return highlightEligibleCode(detectorInput, language)
    }
    const longer = longerGrammar(language)
    const available = language === 'sql' ? sqlRemaining : longer ? longerRemaining : remaining
    if (code.length > available || !eligible(code, language, longer)) return language === 'sql' && code.length ? sqlFallback : plain
    if (language === 'sql') sqlRemaining -= code.length
    else if (longer) longerRemaining -= code.length
    else remaining -= code.length
    return highlightEligibleCode(code, language, language === 'sql' ? 24 * 1024 : SPAN_LIMIT)
  }
}
// Finder uses a disposable WebKit renderer with its own deadline. Only explicit
// grammars use the larger budget, and long JSON Lines streams share one budget.
const FINDER_CSS_SIZE_LIMIT = 128 * 1024
const cssTokenFallback: CodeHighlight = {
  language: 'css', ranges: [], fallback: true, fallbackReason: 'CSS token limit exceeded or tokenization failed.',
}
const cssSizeFallback: CodeHighlight = { ...cssTokenFallback, fallbackReason: 'CSS source size limit exceeded.' }

export function createQuickLookHighlighter(standalone = false, { preserveClassHierarchy = false } = {}) {
  let remaining = 256 * 1024
  let jsonRemaining = 768 * 1024
  let spansRemaining = 64 * 1024
  return (code: string, info: string): CodeHighlight => {
    // Only the native .spec preamble check emits this standalone marker.
    // Ordinary fence labels (including rpmspec and sed) cannot opt in.
    const rpmSource = standalone && info === 'finder-rpmspec'
    const language = rpmSource ? 'rpmspec' : codeLanguage(info)
    // Minified CSS may be one long line. Keep the byte and token bounds, and
    // retain the per-line limit for other grammars and Markdown fences.
    const standaloneCSS = standalone && language === 'css'
    if (standaloneCSS && (code.length > FINDER_CSS_SIZE_LIMIT || encoder.encode(code).length > FINDER_CSS_SIZE_LIMIT)) {
      return cssSizeFallback
    }
    // Pretty-printed JSON can be several times larger than the input file.
    const json = language === 'json'
    const objectiveSource = standalone && (language === 'objectivec' || language === 'objectivecpp')
    const fallback = standaloneCSS ? cssTokenFallback : language === 'sql' ? sqlFallback :
      objectiveSource || rpmSource ? { language, ranges: [], fallback: true, fallbackReason: 'Source highlighting limit exceeded or tokenization failed.' } : plain
    const supported = fenceLexer(language) ? !standalone || rpmSource : lowlight.registered(language)
    if (!language || !supported || !code.length ||
        code.length > (json ? 512 : 128) * 1024 || (rpmSource && encoder.encode(code).length > 128 * 1024) ||
        code.length > (json ? jsonRemaining : remaining) || spansRemaining === 0 ||
        (!standaloneCSS && code.split(/\r\n?|\n/).some(line => line.length > 16 * 1024))) return code.length ? fallback : plain
    if (json) jsonRemaining -= code.length
    else remaining -= code.length
    const result = highlightEligibleCode(code, language, (json ? 64 : 24) * 1024, fallback, preserveClassHierarchy)
    if (result.ranges.length > spansRemaining) return fallback
    spansRemaining -= result.ranges.length
    return rpmSource ? { ...result, language: info } : result
  }
}

const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
export function highlightedHtml(code: string, result: CodeHighlight): string {
  let html = '', from = 0
  for (const range of result.ranges) {
    html += escape(code.slice(from, range.from)) + `<span class="${range.className}">${escape(code.slice(range.from, range.to))}</span>`
    from = range.to
  }
  return html + escape(code.slice(from))
}
