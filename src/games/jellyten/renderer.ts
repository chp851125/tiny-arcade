import type { Viewport } from '../../shared/viewport.ts'
import { COLS, ROWS, TARGET, indexOf } from './logic.ts'
import type { Board, Rect } from './logic.ts'

export const CELL = 64
export const PAD = 28
export const WIDTH = COLS * CELL + PAD * 2
export const HEIGHT = ROWS * CELL + PAD * 2

export interface Scene {
  board: Board
  selection: { rect: Rect; sum: number } | null
  /** 提示高亮的範圍 */
  hint: Rect | null
  /** 去除道具：滑鼠指到的果凍 */
  target: number | null
}

/** 邏輯座標落在哪一格；超出格線時夾到最近的格子 */
export function cellAt(x: number, y: number): { c: number; r: number; inside: boolean } {
  const c = Math.floor((x - PAD) / CELL)
  const r = Math.floor((y - PAD) / CELL)
  return {
    c: Math.min(COLS - 1, Math.max(0, c)),
    r: Math.min(ROWS - 1, Math.max(0, r)),
    inside: c >= 0 && r >= 0 && c < COLS && r < ROWS,
  }
}

export function draw(vp: Viewport, scene: Scene): void {
  const g = vp.ctx
  vp.clear()
  g.fillStyle = '#e4f8f0'
  g.fillRect(0, 0, WIDTH, HEIGHT)
  g.font = '34px "Lilita One", "Noto Sans TC", sans-serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const value = scene.board[indexOf(c, r)]
      if (!value) continue
      const x = PAD + c * CELL
      const y = PAD + r * CELL
      g.fillStyle = '#ff7fab'
      g.fillRect(x + 4, y + 4, CELL - 8, CELL - 8)
      g.fillStyle = '#ffffff'
      g.fillText(String(value), x + CELL / 2, y + CELL / 2)
    }
  }
  if (scene.hint) {
    const { c1, r1, c2, r2 } = scene.hint
    g.lineWidth = 7
    g.strokeStyle = '#e0a100'
    g.strokeRect(PAD + c1 * CELL, PAD + r1 * CELL, (c2 - c1 + 1) * CELL, (r2 - r1 + 1) * CELL)
  }
  if (scene.target !== null) {
    g.lineWidth = 6
    g.strokeStyle = '#d62f2f'
    const x = PAD + (scene.target % COLS) * CELL
    const y = PAD + Math.floor(scene.target / COLS) * CELL
    g.strokeRect(x, y, CELL, CELL)
  }
  if (scene.selection) {
    const { rect, sum } = scene.selection
    g.lineWidth = 5
    g.strokeStyle = sum === TARGET ? '#e0a100' : sum > TARGET ? '#d62f2f' : '#11866a'
    g.strokeRect(
      PAD + rect.c1 * CELL,
      PAD + rect.r1 * CELL,
      (rect.c2 - rect.c1 + 1) * CELL,
      (rect.r2 - rect.r1 + 1) * CELL,
    )
    g.fillStyle = '#1b1b1b'
    g.fillText(String(sum), PAD + (rect.c2 + 0.5) * CELL, PAD + rect.r1 * CELL - 4)
  }
}
