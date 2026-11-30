import './jellyten.css'
import { Button, Card, Dialog } from '../../design/index.ts'
import type { DialogHandle } from '../../design/index.ts'
import { createLoop } from '../../shared/loop.ts'
import type { Loop } from '../../shared/loop.ts'
import { createRandom } from '../../shared/random.ts'
import { createViewport } from '../../shared/viewport.ts'
import type { Viewport } from '../../shared/viewport.ts'
import type { GameContext } from '../types.ts'
import { MODES, TICK_SECONDS, WARNING_SECONDS } from './config.ts'
import type { ModeConfig, ModeId } from './config.ts'
import { TARGET, cellsIn, generate, hasValidMove, rectFrom, remaining, sumOf } from './logic.ts'
import type { Board } from './logic.ts'
import { HEIGHT, WIDTH, cellAt, draw } from './renderer.ts'

/** 果凍十消：框選果凍，總和剛好 10 就消除 */

/** 各模式最高分：只存在模組記憶體，重新整理就歸零 */
const bestScores: Partial<Record<ModeId, number>> = {}

/** 結束後先播放結算動畫，再跳出結算視窗（秒） */
const END_DELAY = 1.4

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
  const sideFoot = el('div', 'jt__side-foot')
  sideFoot.append(pauseButton, finishButton)
  side.append(sideFoot)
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

  const vp: Viewport = createViewport(boardEl, {
    width: WIDTH,
    height: HEIGHT,
    onResize: () => render(),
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

  const render = (): void => {
    const rect = drag ? rectFrom(drag.c, drag.r, drag.endC, drag.endR) : null
    draw(vp, {
      board,
      selection: rect ? { rect, sum: sumOf(board, cellsIn(board, rect)) } : null,
    })
    if (state !== 'menu') updateHud()
  }

  // --- 流程 ---
  const closeDialog = (): void => {
    dialog?.close()
    dialog = null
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
    board = generate(rng).board
    score = 0
    elapsed = 0
    lastTick = 0
    drag = null
    state = 'playing'
    notice.textContent = ''
    const endless = mode.seconds === null
    timeBar.classList.toggle('is-off', endless)
    setText(timeStat.box.firstElementChild as HTMLElement, endless ? '已用時間' : '剩餘時間')
    finishButton.hidden = !endless
    pauseButton.disabled = false
    menu.hidden = true
    play.classList.remove('is-hidden')
    ctx.audio.play('click')
    loop?.resume()
  }

  const finish = (title: string): void => {
    if (state !== 'playing') return
    closeDialog()
    state = 'ending'
    drag = null
    endTitle = title
    endTimer = END_DELAY
    notice.textContent = title
    pauseButton.disabled = true
    finishButton.hidden = true
    ctx.audio.play(remaining(board) === 0 ? 'success' : 'fail')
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
    dialog.open()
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
    dialog.open()
  }

  /** 盤面改變後檢查是否過關或無路可走 */
  const checkBoard = (): void => {
    if (remaining(board) === 0) finish('過關！')
    else if (!hasValidMove(board)) finish('沒有可以消除的組合了')
  }

  // --- 滑鼠框選 ---
  const pointAt = (e: PointerEvent): { x: number; y: number; onBoard: boolean } => {
    const p = vp.toLogical(e.clientX, e.clientY)
    return { ...p, onBoard: p.x >= 0 && p.y >= 0 && p.x <= WIDTH && p.y <= HEIGHT }
  }

  const onPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0 || state !== 'playing' || dialog) return
    const p = pointAt(e)
    const cell = cellAt(p.x, p.y)
    if (!cell.inside) return
    e.preventDefault()
    drag = { c: cell.c, r: cell.r, endC: cell.c, endR: cell.r }
  }

  const onPointerMove = (e: PointerEvent): void => {
    if (!drag) return
    const p = pointAt(e)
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
      ctx.audio.play('click')
      return
    }
    cells.forEach((i) => (board[i] = 0))
    score += cells.length
    ctx.audio.play('score')
    checkBoard()
  }

  const onPointerCancel = (): void => {
    drag = null
  }

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.code !== 'Escape' || e.repeat || state !== 'playing') return
    if (dialog) resume()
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

  const update = (dt: number): void => {
    if (state === 'playing') {
      elapsed += dt
      if (mode.seconds !== null) {
        const left = mode.seconds - elapsed
        const second = Math.ceil(left)
        if (left <= 0) {
          elapsed = mode.seconds
          finish('時間到')
        } else if (second <= TICK_SECONDS && second !== lastTick) {
          lastTick = second
          ctx.audio.play('click')
        }
      }
    } else if (state === 'ending') {
      endTimer -= dt
      if (endTimer <= 0) showResult()
    }
  }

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
    vp.destroy()
    root.remove()
  }
}

export function destroy(): void {
  cleanup?.()
  cleanup = null
}
