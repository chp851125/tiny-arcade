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

/** 隨機挑幾個數字加減 1，讓總和變成 10 的倍數（至少要有 2 個數字） */
function roundTotal(values: number[], rng: Random): void {
  let total = values.reduce((a, b) => a + b, 0)
  // 往最近的 10 的倍數調整，但不能超出這些數字湊得到的範圍
  let goal = Math.round(total / TARGET) * TARGET
  if (goal < values.length) goal += TARGET
  if (goal > values.length * 9) goal -= TARGET
  while (total !== goal) {
    const step = goal > total ? 1 : -1
    const i = rng.int(0, values.length - 1)
    const next = (values[i] as number) + step
    if (next < 1 || next > 9) continue
    values[i] = next
    total += step
  }
}

/**
 * 每格填入隨機的 1~9，總和調成 10 的倍數，且開局一定有可消除的組合。
 * 不保證能全部消完：消除順序會影響最後剩多少。
 */
export function generate(rng: Random): Board {
  for (;;) {
    const board = Array.from({ length: COLS * ROWS }, () => rng.int(1, 9))
    roundTotal(board, rng)
    if (hasValidMove(board)) return board
  }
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

/** 隨機打亂幾次都湊不出可消除組合時，才改用保底作法 */
const SHUFFLE_TRIES = 200

/**
 * 打亂剩餘果凍的數字（位置不變）。結果的總和是 10 的倍數，且一定有可消除的組合。
 * 剩不到 2 顆時無解，原樣回傳。
 */
export function reshuffle(board: Board, rng: Random): Board {
  const cells = board.flatMap((v, i) => (v ? [i] : []))
  if (cells.length < 2) return [...board]
  // 用過「去除」之後總和可能不是 10 的倍數，先微調
  const values = cells.map((i) => board[i] as number)
  roundTotal(values, rng)
  const result = [...board]
  const place = (order: readonly number[]): void => {
    order.forEach((value, k) => {
      result[cells[k] as number] = value
    })
  }
  for (let attempt = 0; attempt < SHUFFLE_TRIES; attempt++) {
    place(rng.shuffle(values))
    if (hasValidMove(result)) return result
  }
  // 保底：指定一組一定能消的果凍湊成 10，其餘維持總和為 10 的倍數
  const group = smallestGroup(board, cells, rng)
  const first = rng.int(1, group.length === 2 ? 9 : 8)
  const fixed = group.length === 2 ? [first, TARGET - first] : [first, 1, TARGET - first - 1]
  const others = cells.filter((i) => !group.includes(i))
  const rest = others.map(() => rng.int(1, 9))
  if (rest.length > 0) roundTotal(rest, rng)
  group.forEach((i, k) => (result[i] = fixed[k] as number))
  others.forEach((i, k) => (result[i] = rest[k] as number))
  return result
}

/**
 * 找一組可以單獨框住的果凍：通常是 2 顆。
 * 只剩 3 顆時整組一起框，避免剩下的 1 顆湊不成 10 的倍數。
 */
function smallestGroup(board: Board, cells: number[], rng: Random): number[] {
  if (cells.length === 3) return cells
  for (const a of rng.shuffle(cells)) {
    for (const b of cells) {
      if (a === b) continue
      const rect = rectFrom(a % COLS, Math.floor(a / COLS), b % COLS, Math.floor(b / COLS))
      if (cellsIn(board, rect).length === 2) return [a, b]
    }
  }
  throw new Error('洗牌找不到可框選的組合')
}
