/**
 * TypeScript in the shapes a mutator gets wrong: what follows a removed
 * statement, brackets that a part of an expression stands in, and
 * assignments. ast-mutators-parse.test.js mutates it; nothing runs it.
 */
import type { Shape } from './shapes'
import { load } from './load'

if (typeof load !== 'function') throw new Error('nothing to load with')

export interface Named { name: string }

export enum Level { Low = 0, High = 1 << 2 }

declare const settings: { depth?: number, names?: string[] }

const defaults = { depth: 3, names: [] as string[] }

export const merge = (given?: Partial<Shape>) => ({ ...given } as Shape)
export const named = <T extends Named>(it: T) => it.name || (it as Named).name
export const found = (list: string[]) => list.length && { first: list[0] }
export const depth = settings.depth ?? defaults.depth ?? 0
export const isFlat = !(settings.names?.length && depth > 0) || !!depth
export const sizes = Array.from(
  settings.names ?? [], (name, index) => name.length * -index)
export const last = Array.from(new Set(sizes)).length ** 2 / sizes.length
export const total = Array.from({ length: 3 }).length - (sizes.length - 1)
export const copies = Object.freeze([...sizes, , (1).toFixed(), ...[...sizes]])
export const anchors = [/^/, /$/g, /^a+?$/m, /\d{2,}[\w-]*/i, /(?<year>.)?/u]

export class Counter<T extends Shape> {
  static count = 0
  static ['computed'] = 1
  static *all() { yield* [1, 2]; yield (Counter.count, 1) }
  private static async first(from = 0) { return await (from ? 1 : 2) }
  #seen = 0
  protected last?: T

  static {
    if (Counter.count < 0) throw new Error('fewer than none')
  }

  constructor(private readonly names: string[] = [], given = (0, 1)) {
    this.names.length = given
    this.names.length++
    ;[this.names.length] = [this.#seen]
    ;({ length: this.names.length, last: this.last = null } = given as any)
  }

  add(shape: T | null): T | undefined {
    if (!shape) return
    const { size = -1, ...rest } = shape as any
    for (const key in rest) {
      if (key === 'skip') continue
      const value = rest[key]!
      if (value instanceof Date || !(key in rest)) break
      this.#seen += value.length ? +value : -size
    }
    delete rest.length
    if (this.#seen > 1e3) return void this.names.push(...rest.names)
    return this.last = shape!
  }

  sorted(by: (a: T, b: T) => number) {
    return (one: T, other: T) => by(one, other) || -1
  }
}

export async function* read(sources: AsyncIterable<string>, max?: number) {
  outer: for await (const source of sources) {
    for (const /* of */ line of source.split('\n')) {
      if (!line) continue outer
      else if (line.trim().length === max) break outer
      switch (line.charAt(0)) {
        case '#': break
        case '>': { yield line.slice(1); break }
        case '<': return line.length > (max || 0) ? line : undefined
        default: yield Math.abs(parseInt((line || '0').trim(), 10))
      }
    }
    try { await load(source) } catch (error) { throw error }
    finally /* finally */ { max = (max ?? 0) - 1 }
  }
}

export default function count(list: number[], ...others: number[][]) {
  let seen = 0
  do seen++; while (seen < list.length)
  while (seen > 0) if (seen % 2 === 0) seen >>= 1; else { seen -= 1 }
  if (seen) return
  else return others.flat().filter((it) => it > 0 && it !== 1)
    .map(it => it ** 2 % 3 * 4).reduce((sum, it) => sum + it, 0)
}
