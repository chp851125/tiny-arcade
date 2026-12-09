import './jellyten.css'
import { Button, Card, Dialog } from '../../design/index.ts'
import type { DialogHandle } from '../../design/index.ts'
import { createLoop } from '../../shared/loop.ts'
import type { Loop } from '../../shared/loop.ts'
import { createRandom } from '../../shared/random.ts'
import { createViewport } from '../../shared/viewport.ts'
import type { Viewport } from '../../shared/viewport.ts'
import type { GameContext } from '../types.ts'
import {
  HINT_SECONDS,
  MODES,
  REMOVE_USES,
  SHUFFLE_USES,
  TICK_SECONDS,
  WARNING_SECONDS,
} from './config.ts'
import type { ModeConfig, ModeId } from './config.ts'
import {
  COLS,
  TARGET,
  cellsIn,
  findMove,
  generate,
  hasValidMove,
  indexOf,
  rectFrom,
  remaining,
  reshuffle,
  sumOf,
} from './logic.ts'
import type { Board, Rect } from './logic.ts'
import { HEIGHT, WIDTH, cellAt, createRenderer } from './renderer.ts'
import type { Renderer } from './renderer.ts'

/** 果凍十消：框選果凍，總和剛好 10 就消除 */

/** 各模式最高分：只存在模組記憶體，重新整理就歸零 */
const bestScores: Partial<Record<ModeId, number>> = {}

/** 結束後先播放結算動畫，再跳出結算視窗（秒）；全清時讓彩帶多飄一會 */
const END_DELAY = 1.4
const CLEAR_DELAY = 2.4

const STUCK_TEXT = '沒有可以消除的組合了！用右邊的道具解圍吧'

type State = 'menu' | 'playing' | 'ending' | 'over'

let cleanup: (() => void) | null = null

function el(tag: string, className: string, text = ''): HTMLElement {
  const node = document.createElement(tag)
  node.className = className
  node.textContent = text
  return node
}

function formatTime(seconds: number): string {
  const total = Math.floor(seconds)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

function createStat(label: string): { box: HTMLElement; value: HTMLElement } {
  const value = el('span', 'jt__stat-value')
  const box = Card({ children: [el('span', 'jt__stat-label', label), value] })
  box.classList.add('jt__stat')
  return { box, value }
}

export function mount(container: HTMLElement, ctx: GameContext): void {
  const rng = createRandom()

  let state: State = 'menu'
  let mode: ModeConfig = MODES[0] as ModeConfig
  let board: Board = []
  let score = 0
  let elapsed = 0
  let endTimer = 0
  let endTitle = ''
  let lastTick = 0
  let drag: { c: number; r: number; endC: number; endR: number } | null = null
  /** 滑鼠目前的邏輯座標，總和泡泡跟著它 */
  let cursor = { x: 0, y: 0 }
  let renderer: Renderer | null = null
  let hintsLeft = 0
  let removeLeft = 0
  let shuffleLeft = 0
  let hint: { rect: Rect; left: number } | null = null
  /** 去除道具的選擇狀態 */
  let picking = false
  /** 去除道具目前指到的果凍 */
  let target: number | null = null
  /** 沒有可消除的組合，只能靠道具 */
  let stuck = false
  let dialog: DialogHandle | null = null
  let loop: Loop | null = null

  // --- 畫面 ---
  const root = el('div', 'jt')
  const play = el('div', 'jt__play')

  const scoreStat = createStat('分數')
  const timeStat = createStat('剩餘時間')
  const leftStat = createStat('剩餘果凍')
  const timeBar = el('div', 'jt__bar')
  const timeFill = el('div', 'jt__bar-fill')
  timeBar.append(timeFill)
  const top = el('div', 'jt__top')
  top.append(scoreStat.box, timeBar, timeStat.box, leftStat.box)

  const boardEl = el('div', 'jt__board')
  const main = el('div', 'jt__main')
  const notice = el('p', 'jt__notice')
  notice.setAttribute('aria-live', 'polite')
  main.append(top, notice, boardEl)

  const pauseButton = Button({ label: '暫停', variant: 'secondary', onClick: () => pause() })
  const finishButton = Button({
    label: '結束',
    variant: 'secondary',
    onClick: () => finish('遊戲結束'),
  })
  const side = el('div', 'jt__side')
  const hintButton = Button({ label: '提示', onClick: () => useHint() })
  const removeButton = Button({ label: '去除', onClick: () => toggleRemove() })
  const shuffleButton = Button({ label: '洗牌', onClick: () => useShuffle() })
  const tools = el('div', 'jt__tools')
  const toolInfo: [HTMLButtonElement, string][] = [
    [hintButton, '標出一組能消的範圍'],
    [removeButton, '移除任一顆果凍'],
    [shuffleButton, '打亂剩下的數字'],
  ]
  toolInfo.forEach(([button, info]) => {
    const tool = el('div', 'jt__tool')
    tool.append(button, el('p', 'jt__tool-info', info))
    tools.append(tool)
  })
  const sideFoot = el('div', 'jt__side-foot')
  sideFoot.append(pauseButton, finishButton)
  side.append(el('h3', 'jt__side-title', '道具'), tools, sideFoot)
  play.append(main, side)

  const menu = el('div', 'jt__menu')
  const modeList = el('div', 'jt__modes')
  MODES.forEach((m) => {
    const card = Card({
      children: [
        el('span', 'jt__mode-name', m.label),
        el('span', 'jt__mode-info', m.seconds === null ? '不限時間' : `限時 ${m.seconds} 秒`),
        el('span', 'jt__mode-info', `提示 ${m.hints} 次`),
      ],
      onClick: () => start(m),
    })
    card.classList.add('jt__mode')
    modeList.append(card)
  })
  menu.append(
    el('h2', 'jt__menu-title', '選擇模式'),
    el('p', 'jt__menu-help', '用滑鼠框選果凍，數字總和剛好 10 就能消除。'),
    modeList,
  )

  root.append(play, menu)
  container.append(root)

  // createViewport 建立時就會呼叫 onResize，這時 render 還沒定義
  let redraw: (() => void) | null = null
  const vp: Viewport = createViewport(boardEl, {
    width: WIDTH,
    height: HEIGHT,
    onResize: () => redraw?.(),
  })

  // --- 畫面更新 ---
  const setText = (node: HTMLElement, text: string): void => {
    if (node.textContent !== text) node.textContent = text
  }

  const updateHud = (): void => {
    setText(scoreStat.value, String(score))
    setText(leftStat.value, String(remaining(board)))
    if (mode.seconds === null) {
      setText(timeStat.value, formatTime(elapsed))
    } else {
      const left = Math.max(0, mode.seconds - elapsed)
      setText(timeStat.value, formatTime(Math.ceil(left)))
      timeFill.style.transform = `scaleX(${left / mode.seconds})`
      timeBar.classList.toggle('is-warning', left <= WARNING_SECONDS)
      timeBar.classList.toggle('is-danger', left <= TICK_SECONDS)
    }
  }

  const updateTools = (): void => {
    const playing = state === 'playing'
    setText(hintButton, `提示 ×${hintsLeft}`)
    setText(removeButton, picking ? '取消去除' : `去除 ×${removeLeft}`)
    setText(shuffleButton, `洗牌 ×${shuffleLeft}`)
    hintButton.disabled = !playing || hintsLeft === 0 || hint !== null || stuck
    removeButton.disabled = !playing || removeLeft === 0
    shuffleButton.disabled = !playing || shuffleLeft === 0 || remaining(board) < 2
    removeButton.classList.toggle('is-suggested', stuck && !removeButton.disabled)
    shuffleButton.classList.toggle('is-suggested', stuck && !shuffleButton.disabled)
  }

  const render = (): void => {
    if (!renderer) return
    const rect = drag ? rectFrom(drag.c, drag.r, drag.endC, drag.endR) : null
    vp.canvas.style.cursor = picking ? 'pointer' : 'crosshair'
    renderer.draw({
      board,
      selection: rect ? { rect, sum: sumOf(board, cellsIn(board, rect)), cursor } : null,
      hint: hint?.rect ?? null,
      target: picking ? target : null,
    })
    if (state !== 'menu') {
      updateHud()
      updateTools()
    }
  }

  // --- 流程 ---
  const closeDialog = (): void => {
    dialog?.close()
    dialog = null
  }

  /** 對話框掛在 body 上，要自己帶入本遊戲的主色 */
  const openDialog = (): void => {
    if (!dialog) return
    const accent = getComputedStyle(container).getPropertyValue('--accent')
    dialog.element.style.setProperty('--accent', accent)
    dialog.open()
  }

  const showMenu = (): void => {
    closeDialog()
    state = 'menu'
    drag = null
    board = []
    play.classList.add('is-hidden')
    menu.hidden = false
    loop?.resume()
  }

  const start = (next: ModeConfig): void => {
    closeDialog()
    mode = next
    board = generate(rng)
    score = 0
    elapsed = 0
    lastTick = 0
    drag = null
    hintsLeft = mode.hints
    removeLeft = REMOVE_USES
    shuffleLeft = SHUFFLE_USES
    hint = null
    picking = false
    stuck = false
    state = 'playing'
    notice.textContent = ''
    const endless = mode.seconds === null
    timeBar.classList.toggle('is-off', endless)
    setText(timeStat.box.firstElementChild as HTMLElement, endless ? '已用時間' : '剩餘時間')
    finishButton.hidden = !endless
    pauseButton.disabled = false
    menu.hidden = true
    play.classList.remove('is-hidden')
    renderer?.reset()
    ctx.audio.play('click')
    loop?.resume()
  }

  const finish = (title: string): void => {
    if (state !== 'playing') return
    closeDialog()
    state = 'ending'
    drag = null
    hint = null
    picking = false
    stuck = false
    endTitle = title
    const allClear = remaining(board) === 0
    endTimer = allClear ? CLEAR_DELAY : END_DELAY
    // 橫幅用短標題，完整原因寫在上方訊息列
    renderer?.celebrate(allClear || title.length <= 5 ? title : '遊戲結束', allClear)
    notice.textContent = title
    pauseButton.disabled = true
    finishButton.hidden = true
    ctx.audio.play(allClear ? 'success' : 'fail')
    loop?.resume()
  }

  const showResult = (): void => {
    state = 'over'
    bestScores[mode.id] = Math.max(bestScores[mode.id] ?? 0, score)

    const summary = el('div', 'jt__result')
    summary.append(el('p', 'jt__result-score', `分數 ${score}`), el('p', '', `模式：${mode.label}`))
    if (mode.seconds === null) {
      summary.append(
        el('p', '', `用時：${formatTime(elapsed)}`),
        el('p', '', `剩餘果凍：${remaining(board)}`),
      )
    }
    const table = el('dl', 'jt__best')
    MODES.forEach((m) => {
      const row = el('div', m.id === mode.id ? 'is-current' : '')
      row.append(el('dt', '', m.label), el('dd', '', String(bestScores[m.id] ?? '—')))
      table.append(row)
    })
    summary.append(el('p', 'jt__best-title', '本次最高分'), table)

    dialog = Dialog({
      title: endTitle,
      content: [summary],
      actions: [
        Button({ label: '回大廳', variant: 'secondary', onClick: () => ctx.exitToLobby() }),
        Button({ label: '換模式', variant: 'secondary', onClick: showMenu }),
        Button({ label: '再來一次', onClick: () => start(mode) }),
      ],
    })
    openDialog()
  }

  const resume = (): void => {
    closeDialog()
    loop?.resume()
  }

  const pause = (): void => {
    if (state !== 'playing' || dialog) return
    drag = null
    render()
    loop?.pause()
    dialog = Dialog({
      title: '暫停',
      content: ['休息一下，準備好再繼續。'],
      actions: [
        Button({ label: '回大廳', variant: 'secondary', onClick: () => ctx.exitToLobby() }),
        Button({ label: '換模式', variant: 'secondary', onClick: showMenu }),
        Button({ label: '重新開始', variant: 'secondary', onClick: () => start(mode) }),
        Button({ label: '繼續', onClick: resume }),
      ],
    })
    // 暫停時整個畫面蓋住，不能趁機看盤面
    dialog.element.classList.add('jt-pause')
    openDialog()
  }

  /** 盤面改變後檢查是否過關或無路可走 */
  const checkBoard = (): void => {
    stuck = false
    notice.textContent = ''
    // 提示的組合已被破壞就收掉
    if (hint && sumOf(board, cellsIn(board, hint.rect)) !== TARGET) hint = null
    if (remaining(board) === 0) {
      finish('過關！')
    } else if (!hasValidMove(board)) {
      if (removeLeft > 0 || (shuffleLeft > 0 && remaining(board) >= 2)) {
        stuck = true
        notice.textContent = STUCK_TEXT
      } else {
        finish('沒有可以消除的組合了')
      }
    }
  }

  // --- 道具 ---
  const canUseTool = (): boolean => state === 'playing' && !dialog && !renderer?.shuffling

  const cancelRemove = (): void => {
    if (!picking) return
    picking = false
    notice.textContent = stuck ? STUCK_TEXT : ''
  }

  const useHint = (): void => {
    if (!canUseTool() || hintsLeft === 0 || hint) return
    const rect = findMove(board, rng)
    if (!rect) return
    cancelRemove()
    // 把框縮到剛好包住果凍
    const cells = cellsIn(board, rect)
    const cs = cells.map((i) => i % COLS)
    const rs = cells.map((i) => Math.floor(i / COLS))
    hint = {
      rect: rectFrom(Math.min(...cs), Math.min(...rs), Math.max(...cs), Math.max(...rs)),
      left: HINT_SECONDS,
    }
    hintsLeft -= 1
    ctx.audio.play('score')
  }

  const toggleRemove = (): void => {
    if (!canUseTool()) return
    if (picking) {
      cancelRemove()
    } else if (removeLeft > 0) {
      picking = true
      target = null
      drag = null
      notice.textContent = '點一顆果凍把它移除（Esc 或再按一次取消）'
    }
    ctx.audio.play('click')
  }

  const removeJelly = (i: number): void => {
    renderer?.pop(board, [i], false)
    board[i] = 0
    removeLeft -= 1
    picking = false
    ctx.audio.play('pop')
    checkBoard()
  }

  const useShuffle = (): void => {
    if (!canUseTool() || shuffleLeft === 0 || remaining(board) < 2) return
    picking = false
    drag = null
    hint = null
    const previous = board
    board = reshuffle(previous, rng)
    renderer?.shuffle(previous)
    shuffleLeft -= 1
    ctx.audio.play('jump')
    checkBoard()
  }

  // --- 滑鼠框選 ---
  const pointAt = (e: PointerEvent): { x: number; y: number; onBoard: boolean } => {
    const p = vp.toLogical(e.clientX, e.clientY)
    return { ...p, onBoard: p.x >= 0 && p.y >= 0 && p.x <= WIDTH && p.y <= HEIGHT }
  }

  const onPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0 || !canUseTool()) return
    const p = pointAt(e)
    cursor = p
    const cell = cellAt(p.x, p.y)
    if (!cell.inside) return
    e.preventDefault()
    if (picking) {
      const i = indexOf(cell.c, cell.r)
      if (board[i]) removeJelly(i)
      return
    }
    drag = { c: cell.c, r: cell.r, endC: cell.c, endR: cell.r }
  }

  const onPointerMove = (e: PointerEvent): void => {
    const p = pointAt(e)
    cursor = p
    if (picking) {
      const hover = cellAt(p.x, p.y)
      const i = indexOf(hover.c, hover.r)
      target = hover.inside && board[i] ? i : null
    }
    if (!drag) return
    // 滑鼠離開棋盤視為取消
    if (!p.onBoard) {
      drag = null
      return
    }
    const cell = cellAt(p.x, p.y)
    drag.endC = cell.c
    drag.endR = cell.r
  }

  const onPointerUp = (e: PointerEvent): void => {
    if (e.button !== 0) return
    onPointerMove(e)
    if (!drag) return
    const rect = rectFrom(drag.c, drag.r, drag.endC, drag.endR)
    drag = null
    const cells = cellsIn(board, rect)
    if (cells.length === 0) return
    if (sumOf(board, cells) !== TARGET) {
      renderer?.reject(rect)
      ctx.audio.play('click')
      return
    }
    renderer?.pop(board, cells, true)
    cells.forEach((i) => (board[i] = 0))
    score += cells.length
    ctx.audio.play('pop')
    checkBoard()
  }

  const onPointerCancel = (): void => {
    drag = null
  }

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.code !== 'Escape' || e.repeat || state !== 'playing') return
    if (dialog) resume()
    else if (picking) cancelRemove()
    else pause()
  }
  const onVisibility = (): void => {
    if (document.hidden) pause()
  }

  vp.canvas.addEventListener('pointerdown', onPointerDown)
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('pointercancel', onPointerCancel)
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('blur', pause)
  document.addEventListener('visibilitychange', onVisibility)
  // 畫布暫時失效（畫面變白）時先暫停，免得看不到盤面還在扣時間
  vp.canvas.addEventListener('contextlost', pause)

  const update = (dt: number): void => {
    renderer?.update(dt)
    if (state === 'playing') {
      elapsed += dt
      if (hint && (hint.left -= dt) <= 0) hint = null
      if (mode.seconds !== null) {
        const left = mode.seconds - elapsed
        const second = Math.ceil(left)
        if (left <= 0) {
          elapsed = mode.seconds
          finish('時間到')
        } else if (second <= TICK_SECONDS && second !== lastTick) {
          lastTick = second
          ctx.audio.play('tick')
        }
      }
    } else if (state === 'ending') {
      endTimer -= dt
      if (endTimer <= 0) showResult()
    }
  }

  renderer = createRenderer(vp, () => render())
  redraw = render
  play.classList.add('is-hidden')
  loop = createLoop({ update, render })
  loop.start()

  cleanup = () => {
    loop?.stop()
    loop = null
    closeDialog()
    vp.canvas.removeEventListener('pointerdown', onPointerDown)
    window.removeEventListener('pointermove', onPointerMove)
    window.removeEventListener('pointerup', onPointerUp)
    window.removeEventListener('pointercancel', onPointerCancel)
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('blur', pause)
    document.removeEventListener('visibilitychange', onVisibility)
    vp.canvas.removeEventListener('contextlost', pause)
    renderer?.destroy()
    renderer = null
    vp.destroy()
    root.remove()
  }
}

export function destroy(): void {
  cleanup?.()
  cleanup = null
}
