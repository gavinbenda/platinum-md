// Just enough of an XML property list parser for macOS's .TOC.plist (dicts,
// arrays, integers, strings, booleans). Plain CommonJS, tested in
// test/cd/backends.test.js.
function parsePlist (xml) {
  const tokens = xml.replace(/<\?xml[^>]*>|<!DOCTYPE[^>]*>|<!--[\s\S]*?-->/g, '')
    .match(/<[^>]+>|[^<]+/g) || []
  let i = 0
  const next = () => tokens[i++]
  const skipText = () => { while (i < tokens.length && !tokens[i].startsWith('<')) i++ }

  function value () {
    skipText()
    const tag = next()
    if (!tag) return undefined
    if (tag === '<dict/>') return {}
    if (tag === '<array/>') return []
    if (tag === '<true/>') return true
    if (tag === '<false/>') return false
    if (tag === '<string/>') return ''
    const name = tag.match(/^<(\w+)/)[1]
    if (name === 'dict') {
      const dict = {}
      for (;;) {
        skipText()
        if (tokens[i] === '</dict>') { i++; return dict }
        next() // <key>
        const key = decode(next() || '')
        next() // </key>
        dict[key] = value()
      }
    }
    if (name === 'array') {
      const list = []
      for (;;) {
        skipText()
        if (tokens[i] === '</array>') { i++; return list }
        list.push(value())
      }
    }
    const text = tokens[i] && !tokens[i].startsWith('<') ? decode(next()) : ''
    next() // closing tag
    if (name === 'integer') return parseInt(text, 10)
    if (name === 'real') return parseFloat(text)
    return text
  }

  // Skip to the top-level value inside <plist>
  while (i < tokens.length && !/^<(dict|array)\b/.test(tokens[i])) i++
  return value()
}

function decode (text) {
  return text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
}

module.exports = { parsePlist }
