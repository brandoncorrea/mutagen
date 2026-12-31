/**
 * Something for every built-in mutator to change, where the other samples
 * have nothing for it. ast-mutators-parse.test.js mutates it; nothing runs
 * it.
 */
export function compare(a, b) {
  if (a <= b) { a-- }
  while (a != b) { b *= 2 }
  do { a /= 2 } while (a)
  a %= b
  a **= b
  a &&= b
  a ??= b
  a &= b
  a |= b
  a ^= b
  a <<= b
  a >>>= b
  return a | b ^ a >> b >>> 1
}

export function text(given) {
  if (!given) return ''
  if (given.startsWith('a') || given.endsWith('b')) return ""
  return given.trimStart().trimEnd().toLowerCase().toUpperCase()
    .replace(/\D\W\s\S/, given.indexOf('c') || '')
    .replaceAll('d', given.lastIndexOf('e')).charCodeAt(0).valueOf()
}

export function numbers(given) {
  const all = given.map(Number).map(Boolean).flatMap(parseFloat)
  all.shift()
  all.unshift(Math.min(...all), Math.sign(all[0]))
  all.splice(0, 1)
  all.sort().forEach(each => Math.floor(each))
  return all.some(isNaN) || all.every(isFinite)
    ? all.find(each => Math.ceil(each) + Math.round(each))
    : all.findIndex(each => Math.sqrt(each) - Math.trunc(each))
}

export function objects(given, more) {
  const keys = Object.keys(given).concat(Object.values(more))
  const known = new Map(Object.entries(Object.seal(given)))
  const seen = new Set(keys)
  if (known.has(keys[0])) seen.add(known.get(keys[0]))
  seen.delete(keys[1])
  const sum = Number(keys[0]) + parseFloat(keys[1])
  if (Boolean(sum)) throw new TypeError(keys.join(', '))
  return { ...JSON.parse(JSON.stringify(given)), ...more, sum }
}

export function addresses(given) {
  return encodeURIComponent(decodeURIComponent(given))
}

export function promises(all) {
  const first = Promise.race([Promise.all(all), Promise.any(all)])
  return Promise.allSettled([first, Promise.resolve(1), Promise.reject(2)])
    .then(known => known.reduceRight((sum, each) => sum + each))
    .catch(error => error)
}
