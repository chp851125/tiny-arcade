import { createRandom } from '../../shared/random.ts'
import type { Viewport } from '../../shared/viewport.ts'
import { createEffects } from './effects.ts'
import { COLS, ROWS, TARGET } from './logic.ts'
import type { Board, Rect } from './logic.ts'
import { SHADES, createSpriteCache } from './sprites.ts'

export const CELL = 64
export const PAD = 28
export const WIDTH = COLS * CELL + PAD * 2
export const HEIGHT = ROWS * CELL + PAD * 2

/** 消除動畫：壓扁 → 彈起 → 爆開（秒） */
const SQUASH = 0.09
const POP = 0.21
const SHUFFLE_TIME = 0.65
const REJECT_TIME = 0.35
const SHAKE_TIME = 0.22
const INTRO_TIME = 0.55

export interface Scene {
  board: Board
  selection: { rect: Rect; sum: number; cursor: { x: number; y: number } } | null
  /** 提示高亮的範圍 */
  hint: Rect | null
  /** 去除道具：滑鼠指到的果凍 */
  target: number | null
}

export interface Renderer {
  draw: (scene: Scene) => void
  update: (dt: number) => void
  /** 新的一局：清掉特效並播放進場動畫 */
  reset: () => void
  /** 消除果凍（要在盤面清空前呼叫）；showScore 為 true 時飄出 +N */
  pop: (board: Board, cells: readonly number[], showScore: boolean) => void
  /** 框選失敗：框抖動後淡出 */
  reject: (rect: Rect) => void
  shuffle: (previous: Board) => void
  /** 洗牌動畫播放中 */
  readonly shuffling: boolean
  /** 結算動畫：橫幅，全清時撒彩帶 */
  celebrate: (title: string, allClear: boolean) => void
  destroy: () => void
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

const centerX = (i: number): number => PAD + ((i % COLS) + 0.5) * CELL
const centerY = (i: number): number => PAD + (Math.floor(i / COLS) + 0.5) * CELL

const inRect = (i: number, rect: Rect): boolean => {
  const c = i % COLS
  const r = Math.floor(i / COLS)
  return c >= rect.c1 && c <= rect.c2 && r >= rect.r1 && r <= rect.r2
}

function boxPath(g: CanvasRenderingContext2D, rect: Rect, grow = 0): void {
  g.beginPath()
  g.roundRect(
    PAD + rect.c1 * CELL - grow,
    PAD + rect.r1 * CELL - grow,
    (rect.c2 - rect.c1 + 1) * CELL + grow * 2,
    (rect.r2 - rect.r1 + 1) * CELL + grow * 2,
    18,
  )
}

/** 畫棋盤背景（只在畫布尺寸改變時重畫一次） */
function paintBackground(g: CanvasRenderingContext2D): void {
  const panel = (): void => {
    g.beginPath()
    g.roundRect(6, 6, WIDTH - 12, HEIGHT - 12, 34)
  }
  const fill = g.createLinearGradient(0, 0, WIDTH, HEIGHT)
  fill.addColorStop(0, '#d9fbef')
  fill.addColorStop(0.55, '#fdfbea')
  fill.addColorStop(1, '#ffe6f0')
  panel()
  g.fillStyle = fill
  g.fill()

  g.save()
  g.clip()
  // 淡淡光暈
  const glows: [number, number, number, string][] = [
    [WIDTH * 0.15, HEIGHT * 0.1, 360, '255,255,255'],
    [WIDTH * 0.82, HEIGHT * 0.2, 300, '150,235,210'],
    [WIDTH * 0.55, HEIGHT * 0.95, 380, '255,190,215'],
  ]
  for (const [x, y, r, rgb] of glows) {
    const glow = g.createRadialGradient(x, y, 0, x, y, r)
    glow.addColorStop(0, `rgba(${rgb},0.75)`)
    glow.addColorStop(1, `rgba(${rgb},0)`)
    g.fillStyle = glow
    g.fillRect(0, 0, WIDTH, HEIGHT)
  }
  // 波點底紋
  g.fillStyle = 'rgba(38,170,135,0.13)'
  for (let y = 0, row = 0; y < HEIGHT; y += 26, row++) {
    for (let x = (row % 2) * 13; x < WIDTH; x += 26) {
      g.beginPath()
      g.arc(x, y, 3, 0, Math.PI * 2)
      g.fill()
    }
  }
  g.restore()

  // 每格的淺色凹槽
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      g.beginPath()
      g.roundRect(PAD + c * CELL + 3, PAD + r * CELL + 3, CELL - 6, CELL - 6, 16)
      g.fillStyle = (r + c) % 2 === 0 ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.32)'
      g.fill()
    }
  }

  panel()
  g.lineWidth = 8
  g.strokeStyle = '#8fe3c8'
  g.stroke()
  g.beginPath()
  g.roundRect(13, 13, WIDTH - 26, HEIGHT - 26, 28)
  g.lineWidth = 3
  g.strokeStyle = 'rgba(255,255,255,0.9)'
  g.stroke()
}

export function createRenderer(vp: Viewport, onReady: () => void): Renderer {
  const rng = createRandom()
  const sprites = createSpriteCache(onReady)
  const effects = createEffects(rng)
  const background = document.createElement('canvas')

  let shades: number[] = []
  let time = 0
  let intro = INTRO_TIME
  let shake = 0
  let ghosts: { i: number; digit: number; shade: number; age: number }[] = []
  let rejected: { rect: Rect; age: number } | null = null
  let shuffled: { previous: Board; age: number } | null = null
  let banner: { title: string; age: number } | null = null

  const reset = (): void => {
    shades = Array.from({ length: COLS * ROWS }, () => rng.int(0, SHADES.length - 1))
    effects.clear()
    ghosts = []
    rejected = null
    shuffled = null
    banner = null
    shake = 0
    intro = 0
  }
  reset()

  // 畫布內容被瀏覽器回收後，快取的果凍與背景也都變成空白，要全部重畫
  const onRestored = (): void => {
    sprites.invalidate()
    background.width = 0
    onReady()
  }
  vp.canvas.addEventListener('contextrestored', onRestored)

  const drawBackground = (g: CanvasRenderingContext2D): void => {
    const { width, height } = vp.canvas
    if (background.width !== width || background.height !== height) {
      background.width = width
      background.height = height
      const bg = background.getContext('2d')
      if (bg) {
        bg.setTransform(width / WIDTH, 0, 0, height / HEIGHT, 0, 0)
        paintBackground(bg)
      }
    }
    g.drawImage(background, 0, 0, WIDTH, HEIGHT)
  }

  /** 以格子中心為基準畫一顆果凍，可縮放與旋轉；壓扁時底部貼地 */
  const drawJelly = (
    g: CanvasRenderingContext2D,
    i: number,
    digit: number,
    sx: number,
    sy: number,
    dy = 0,
    angle = 0,
  ): void => {
    const pixels = Math.max(1, Math.round((CELL * vp.canvas.width) / WIDTH))
    const sprite = sprites.get(digit, shades[i] ?? 0, pixels)
    if (sx === 1 && sy === 1 && dy === 0 && angle === 0) {
      g.drawImage(sprite, centerX(i) - CELL / 2, centerY(i) - CELL / 2, CELL, CELL)
      return
    }
    if (sx <= 0 || sy <= 0) return
    g.save()
    g.translate(centerX(i), centerY(i) + dy + ((1 - sy) * CELL) / 2)
    g.rotate(angle)
    g.scale(sx, sy)
    g.drawImage(sprite, -CELL / 2, -CELL / 2, CELL, CELL)
    g.restore()
  }

  const drawBoard = (g: CanvasRenderingContext2D, scene: Scene): void => {
    const { selection, hint, target } = scene
    const lifted: (() => void)[] = []
    scene.board.forEach((digit, i) => {
      if (!digit) return
      if (shuffled) {
        // 洗牌：由左到右依序轉一圈，轉到最小時換數字
        const delay = ((i % COLS) / COLS) * 0.25
        const t = Math.min(1, Math.max(0, (shuffled.age - delay) / (SHUFFLE_TIME - 0.25)))
        const scale = Math.max(0.05, Math.abs(Math.cos(t * Math.PI)))
        const shown = t < 0.5 ? (shuffled.previous[i] ?? digit) : digit
        drawJelly(g, i, shown, scale, scale, -Math.sin(t * Math.PI) * 12, t * Math.PI * 2)
      } else if (intro < INTRO_TIME) {
        const delay = (((i % COLS) + Math.floor(i / COLS)) / (COLS + ROWS)) * 0.3
        const t = Math.min(1, Math.max(0, (intro - delay) / 0.25))
        // 稍微超出再回彈
        const scale = 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2
        drawJelly(g, i, digit, scale, scale)
      } else if (selection && inRect(i, selection.rect)) {
        const grow = selection.sum === TARGET ? 1.13 + Math.sin(time * 14) * 0.025 : 1.08
        lifted.push(() => drawJelly(g, i, digit, grow, grow))
      } else if (target === i) {
        lifted.push(() => drawJelly(g, i, digit, 1.15, 1.15, 0, Math.sin(time * 22) * 0.14))
      } else if (hint && inRect(i, hint)) {
        const wave = Math.abs(Math.sin(time * 7))
        lifted.push(() => drawJelly(g, i, digit, 1 + wave * 0.07, 1 + wave * 0.07, -wave * 7))
      } else if (banner) {
        // 結束時剩下的果凍輕輕搖晃
        drawJelly(g, i, digit, 1, 1, 0, Math.sin(time * 5 + i) * 0.07)
      } else {
        drawJelly(g, i, digit, 1, 1)
      }
    })
    lifted.forEach((paint) => paint())
  }

  const drawHint = (g: CanvasRenderingContext2D, rect: Rect): void => {
    const pulse = (Math.sin(time * 7) + 1) / 2
    g.save()
    boxPath(g, rect, 2 + pulse * 4)
    g.fillStyle = `rgba(255,214,60,${0.18 + pulse * 0.18})`
    g.fill()
    g.shadowColor = '#ffb800'
    g.shadowBlur = 14 + pulse * 18
    g.lineWidth = 6
    g.strokeStyle = '#ffc61a'
    g.stroke()
    g.restore()
  }

  const drawTarget = (g: CanvasRenderingContext2D, i: number): void => {
    g.save()
    g.beginPath()
    g.arc(centerX(i), centerY(i), CELL * 0.62, 0, Math.PI * 2)
    g.setLineDash([12, 8])
    g.lineDashOffset = -time * 45
    g.lineWidth = 6
    g.strokeStyle = '#e0304e'
    g.stroke()
    g.restore()
  }

  /** 框選框的底色（畫在果凍下面）與虛線邊框（畫在上面） */
  const selectionColors = (sum: number): { fill: string; line: string; glow: string } => {
    if (sum === TARGET) return { fill: 'rgba(255,220,70,0.45)', line: '#ffab00', glow: '#ffd23a' }
    if (sum > TARGET) return { fill: 'rgba(255,80,80,0.22)', line: '#e0304e', glow: '' }
    return { fill: 'rgba(45,200,165,0.2)', line: '#128a6d', glow: '' }
  }

  const drawSelectionFrame = (g: CanvasRenderingContext2D, rect: Rect, sum: number): void => {
    const { line, glow } = selectionColors(sum)
    g.save()
    boxPath(g, rect, 3)
    if (glow) {
      g.shadowColor = glow
      g.shadowBlur = 30
      g.lineWidth = 9
      g.strokeStyle = '#fff6c2'
      g.stroke()
    }
    g.setLineDash([16, 10])
    g.lineDashOffset = -time * 55
    g.lineWidth = 5
    g.lineCap = 'round'
    g.strokeStyle = line
    g.stroke()
    g.restore()
  }

  const drawBubble = (g: CanvasRenderingContext2D, sum: number, x: number, y: number): void => {
    const { line } = selectionColors(sum)
    const r = sum === TARGET ? 34 : 30
    const bx = Math.min(WIDTH - r - 4, Math.max(r + 4, x + 44))
    const by = Math.min(HEIGHT - r - 4, Math.max(r + 4, y - 44))
    g.save()
    g.shadowColor = 'rgba(90,20,60,0.35)'
    g.shadowBlur = 12
    g.shadowOffsetY = 4
    g.beginPath()
    g.arc(bx, by, r, 0, Math.PI * 2)
    g.fillStyle = sum === TARGET ? '#fff0a6' : '#ffffff'
    g.fill()
    g.shadowColor = 'transparent'
    g.lineWidth = 5
    g.strokeStyle = line
    g.stroke()
    g.fillStyle = line
    g.font = `${sum > 99 ? 26 : 34}px "Lilita One", sans-serif`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(String(sum), bx, by + 2)
    g.restore()
  }

  const drawBanner = (g: CanvasRenderingContext2D, title: string, age: number): void => {
    const t = Math.min(1, age / 0.45)
    const scale = 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2
    g.save()
    g.fillStyle = `rgba(80,20,55,${0.18 * t})`
    g.beginPath()
    g.roundRect(6, 6, WIDTH - 12, HEIGHT - 12, 34)
    g.fill()
    g.translate(WIDTH / 2, HEIGHT / 2)
    g.scale(scale, scale)
    g.font = '88px "Lilita One", "Noto Sans TC", sans-serif'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.lineJoin = 'round'
    g.lineWidth = 18
    g.strokeStyle = '#7d1243'
    g.strokeText(title, 0, 0)
    g.fillStyle = '#fff3a8'
    g.fillText(title, 0, 0)
    g.restore()
  }

  return {
    reset,
    draw(scene) {
      const g = vp.ctx
      vp.clear()
      g.save()
      if (shake > 0) {
        const power = (shake / SHAKE_TIME) * 4
        g.translate(Math.sin(time * 90) * power, Math.cos(time * 75) * power)
      }
      drawBackground(g)
      const { selection, hint, target } = scene
      if (selection) {
        boxPath(g, selection.rect, 3)
        g.fillStyle = selectionColors(selection.sum).fill
        g.fill()
      }
      drawBoard(g, scene)
      if (hint) drawHint(g, hint)
      if (target !== null) drawTarget(g, target)
      for (const ghost of ghosts) {
        if (ghost.age < SQUASH) {
          const t = ghost.age / SQUASH
          drawJelly(g, ghost.i, ghost.digit, 1 + t * 0.3, 1 - t * 0.32)
        } else {
          const t = (ghost.age - SQUASH) / (POP - SQUASH)
          drawJelly(g, ghost.i, ghost.digit, 1.3 - t * 0.35, 0.68 + t * 0.62, -t * 16)
        }
      }
      if (rejected) {
        const t = rejected.age / REJECT_TIME
        g.save()
        g.globalAlpha = 1 - t
        g.translate(Math.sin(t * Math.PI * 7) * 9 * (1 - t), 0)
        boxPath(g, rejected.rect, 3)
        g.lineWidth = 6
        g.strokeStyle = '#e0304e'
        g.stroke()
        g.restore()
      }
      if (selection) drawSelectionFrame(g, selection.rect, selection.sum)
      if (banner) drawBanner(g, banner.title, banner.age)
      effects.draw(g)
      if (selection) drawBubble(g, selection.sum, selection.cursor.x, selection.cursor.y)
      g.restore()
    },
    update(dt) {
      time += dt
      intro = Math.min(INTRO_TIME, intro + dt)
      shake = Math.max(0, shake - dt)
      ghosts.forEach((ghost) => {
        ghost.age += dt
        if (ghost.age >= POP) {
          effects.burst(centerX(ghost.i), centerY(ghost.i) - 16, SHADES[ghost.shade]?.base ?? '')
        }
      })
      ghosts = ghosts.filter((ghost) => ghost.age < POP)
      if (rejected && (rejected.age += dt) >= REJECT_TIME) rejected = null
      if (shuffled && (shuffled.age += dt) >= SHUFFLE_TIME) shuffled = null
      if (banner) banner.age += dt
      effects.update(dt)
    },
    pop(board, cells, showScore) {
      let x = 0
      let y = 0
      for (const i of cells) {
        ghosts.push({ i, digit: board[i] ?? 0, shade: shades[i] ?? 0, age: 0 })
        x += centerX(i) / cells.length
        y += centerY(i) / cells.length
      }
      if (showScore) effects.label(`+${cells.length}`, x, y)
      shake = SHAKE_TIME
      intro = INTRO_TIME
    },
    reject(rect) {
      rejected = { rect, age: 0 }
    },
    shuffle(previous) {
      shuffled = { previous, age: 0 }
      intro = INTRO_TIME
      previous.forEach((digit, i) => {
        if (digit && rng.next() < 0.35) effects.sparkle(centerX(i), centerY(i))
      })
    },
    get shuffling() {
      return shuffled !== null
    },
    celebrate(title, allClear) {
      banner = { title, age: 0 }
      shuffled = null
      if (allClear) effects.confetti(WIDTH)
    },
    destroy() {
      vp.canvas.removeEventListener('contextrestored', onRestored)
      sprites.destroy()
      effects.clear()
      background.width = 0
    },
  }
}
