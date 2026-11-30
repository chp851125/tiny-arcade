import type { Random } from '../../shared/random.ts'

export const COLS = 17
export const ROWS = 10
export const TARGET = 10

/** 盤面：長度 COLS × ROWS，0 表示空格，1~9 是果凍數字 */
export type Board = number[]

/** 格線上的矩形（含頭尾） */
export interface Rect {
  c1: number
  r1: number
  c2: number
  r2: number
}

export interface Generated {
  board: Board
  /** 產生時使用的分組（每組總和 10），驗證用 */
  groups: Rect[]
}

export const indexOf = (c: number, r: number): number => r * COLS + c

/** 由兩個角落格建立矩形 */
export function rectFrom(c1: number, r1: number, c2: number, r2: number): Rect {
  return {
    c1: Math.min(c1, c2),
    r1: Math.min(r1, r2),
    c2: Math.max(c1, c2),
    r2: Math.max(r1, r2),
  }
}

/** 矩形內剩餘果凍的格子索引 */
export function cellsIn(board: Board, rect: Rect): number[] {
  const cells: number[] = []
  for (let r = rect.r1; r <= rect.r2; r++) {
    for (let c = rect.c1; c <= rect.c2; c++) {
      const i = indexOf(c, r)
      if (board[i]) cells.push(i)
    }
  }
  return cells
}

export function sumOf(board: Board, cells: readonly number[]): number {
  return cells.reduce((total, i) => total + (board[i] ?? 0), 0)
}

export function remaining(board: Board): number {
  return board.reduce((n, v) => n + (v ? 1 : 0), 0)
}

// --- 盤面產生 ---

/** 面積 2~5 的長方形形狀與權重（小的多一點，開局比較好找） */
const SHAPES: readonly { w: number; h: number; weight: number }[] = [
  { w: 2, h: 1, weight: 4 },
  { w: 1, h: 2, weight: 4 },
  { w: 3, h: 1, weight: 2.5 },
  { w: 1, h: 3, weight: 2.5 },
  { w: 2, h: 2, weight: 2.5 },
  { w: 4, h: 1, weight: 0.8 },
  { w: 1, h: 4, weight: 0.8 },
  { w: 5, h: 1, weight: 0.5 },
  { w: 1, h: 5, weight: 0.5 },
]

/** 依權重決定嘗試順序 */
function weightedOrder<T extends { weight: number }>(items: readonly T[], rng: Random): T[] {
  return items
    .map((item) => ({ item, key: Math.pow(rng.next(), 1 / item.weight) }))
    .sort((a, b) => b.key - a.key)
    .map((entry) => entry.item)
}

/** 把整個盤面切成長方形（不留空格）；用回溯法，超過步數就回傳 null 讓外層重來 */
function tile(rng: Random): Rect[] | null {
  const used = new Array<boolean>(COLS * ROWS).fill(false)
  const rects: Rect[] = []
  let budget = 5000

  const fits = (c: number, r: number, w: number, h: number): boolean => {
    if (c + w > COLS || r + h > ROWS) return false
    for (let y = r; y < r + h; y++) {
      for (let x = c; x < c + w; x++) if (used[indexOf(x, y)]) return false
    }
    return true
  }
  const mark = (rect: Rect, value: boolean): void => {
    for (let r = rect.r1; r <= rect.r2; r++) {
      for (let c = rect.c1; c <= rect.c2; c++) used[indexOf(c, r)] = value
    }
  }
  const fill = (from: number): boolean => {
    let i = from
    while (i < used.length && used[i]) i++
    if (i === used.length) return true
    if (--budget < 0) return false
    const c = i % COLS
    const r = Math.floor(i / COLS)
    for (const shape of weightedOrder(SHAPES, rng)) {
      if (!fits(c, r, shape.w, shape.h)) continue
      const rect = { c1: c, r1: r, c2: c + shape.w - 1, r2: r + shape.h - 1 }
      mark(rect, true)
      rects.push(rect)
      if (fill(i + 1)) return true
      rects.pop()
      mark(rect, false)
      if (budget < 0) return false
    }
    return false
  }

  return fill(0) ? rects : null
}

/** 把 10 拆成 parts 個 1~9 的所有組合（不分順序） */
function combosOf(parts: number): number[][] {
  const result: number[][] = []
  const walk = (left: number, count: number, min: number, acc: number[]): void => {
    if (count === 0) {
      if (left === 0) result.push([...acc])
      return
    }
    for (let v = min; v <= 9 && v * count <= left; v++) {
      acc.push(v)
      walk(left - v, count - 1, v, acc)
      acc.pop()
    }
  }
  walk(TARGET, parts, 1, [])
  return result
}

/** 回傳一個分配數字的函式：用過越多次的組合越不容易再被選到 */
function createNumberPicker(rng: Random): (count: number) => number[] {
  const used = new Map<string, number>()
  return (count) => {
    const options = combosOf(count).map((values) => ({
      values,
      weight: 1 / (1 + (used.get(values.join()) ?? 0)) ** 2,
    }))
    let roll = rng.next() * options.reduce((sum, o) => sum + o.weight, 0)
    const chosen = options.find((o) => (roll -= o.weight) <= 0) ?? options[options.length - 1]
    if (!chosen) throw new Error(`無法把 ${TARGET} 拆成 ${count} 份`)
    used.set(chosen.values.join(), (used.get(chosen.values.join()) ?? 0) + 1)
    return rng.shuffle(chosen.values)
  }
}

/** 產生一盤保證可以全部消除的盤面 */
export function generate(rng: Random): Generated {
  let groups: Rect[] | null = null
  while (!groups) groups = tile(rng)
  const board: Board = new Array<number>(COLS * ROWS).fill(0)
  const pick = createNumberPicker(rng)
  for (const rect of groups) {
    const cells: number[] = []
    for (let r = rect.r1; r <= rect.r2; r++) {
      for (let c = rect.c1; c <= rect.c2; c++) cells.push(indexOf(c, r))
    }
    pick(cells.length).forEach((value, k) => {
      board[cells[k] as number] = value
    })
  }
  return { board, groups }
}

// --- 搜尋 ---

/** 二維前綴和：回傳查詢任意矩形總和的函式 */
function prefixSum(values: readonly number[]): (rect: Rect) => number {
  const W = COLS + 1
  const table = new Array<number>(W * (ROWS + 1)).fill(0)
  const at = (c: number, r: number): number => table[r * W + c] as number
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      table[(r + 1) * W + c + 1] =
        (values[indexOf(c, r)] ?? 0) + at(c, r + 1) + at(c + 1, r) - at(c, r)
    }
  }
  return ({ c1, r1, c2, r2 }) => at(c2 + 1, r2 + 1) - at(c1, r2 + 1) - at(c2 + 1, r1) + at(c1, r1)
}

/** 找出一組可消除的矩形（果凍數最少、範圍最小者之中隨機挑一個）；沒有就回傳 null */
export function findMove(board: Board, rng?: Random): Rect | null {
  const sum = prefixSum(board)
  const count = prefixSum(board.map((v) => (v ? 1 : 0)))
  let best: Rect[] = []
  let bestScore = Infinity
  for (let r1 = 0; r1 < ROWS; r1++) {
    for (let r2 = r1; r2 < ROWS; r2++) {
      for (let c1 = 0; c1 < COLS; c1++) {
        for (let c2 = c1; c2 < COLS; c2++) {
          const rect = { c1, r1, c2, r2 }
          const total = sum(rect)
          // 總和隨寬度只增不減，超過就不用再往右找
          if (total > TARGET) break
          if (total < TARGET) continue
          const score = count(rect) * 1000 + (c2 - c1 + 1) * (r2 - r1 + 1)
          if (score < bestScore) {
            bestScore = score
            best = [rect]
          } else if (score === bestScore) {
            best.push(rect)
          }
        }
      }
    }
  }
  if (best.length === 0) return null
  return rng ? rng.pick(best) : (best[0] as Rect)
}

export function hasValidMove(board: Board): boolean {
  return findMove(board) !== null
}

// --- 洗牌 ---

/**
 * 重新分配剩餘果凍的數字（位置不變），結果保證可以依某個順序全部消除。
 * 作法：在盤面副本上反覆圈出一個矩形（內含 2 顆以上剩餘果凍）當成一組並移除，
 * 每組分配總和為 10 的數字。只要剩 2 顆以上就一定圈得到，且不讓最後落單 1 顆。
 * 剩不到 2 顆時無解，原樣回傳。
 */
export function reshuffle(board: Board, rng: Random): Board {
  if (remaining(board) < 2) return [...board]
  const work = [...board]
  const result = new Array<number>(board.length).fill(0)
  const pick = createNumberPicker(rng)
  for (let left = remaining(work); left > 0; left = remaining(work)) {
    const cells = pickGroup(work, left, rng)
    pick(cells.length).forEach((value, k) => {
      result[cells[k] as number] = value
    })
    cells.forEach((i) => (work[i] = 0))
  }
  return result
}

/** 挑一組可以被單一矩形框住的剩餘果凍；優先 2~5 顆、範圍小者 */
function pickGroup(work: Board, left: number, rng: Random): number[] {
  const count = prefixSum(work.map((v) => (v ? 1 : 0)))
  const sizes = [...rng.shuffle([2, 2, 3, 3, 4, 5]), 2, 3, 4, 5, 6, 7, 8, 9]
  const anchors = rng.shuffle(work.flatMap((v, i) => (v ? [i] : [])))
  for (const anchor of anchors) {
    const ac = anchor % COLS
    const ar = Math.floor(anchor / COLS)
    for (const size of sizes) {
      // 剩 1 顆時湊不出 10
      if (size > left || left - size === 1) continue
      let best: Rect[] = []
      let bestArea = Infinity
      for (let r1 = 0; r1 <= ar; r1++) {
        for (let r2 = ar; r2 < ROWS; r2++) {
          for (let c1 = 0; c1 <= ac; c1++) {
            for (let c2 = ac; c2 < COLS; c2++) {
              const rect = { c1, r1, c2, r2 }
              if (count(rect) !== size) continue
              const area = (c2 - c1 + 1) * (r2 - r1 + 1)
              if (area < bestArea) {
                bestArea = area
                best = [rect]
              } else if (area === bestArea) {
                best.push(rect)
              }
            }
          }
        }
      }
      if (best.length > 0) return cellsIn(work, rng.pick(best))
    }
  }
  throw new Error('洗牌分組失敗')
}
