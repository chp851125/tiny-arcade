/** 粒子、星光、飄字與彩帶；全部由遊戲主迴圈推進，沒有自己的計時器 */

import type { Random } from '../../shared/random.ts'

interface Particle {
  kind: 'chunk' | 'star' | 'ribbon'
  x: number
  y: number
  vx: number
  vy: number
  gravity: number
  size: number
  color: string
  angle: number
  spin: number
  age: number
  life: number
}

interface Label {
  text: string
  x: number
  y: number
  age: number
}

const LABEL_LIFE = 0.9
const MAX_PARTICLES = 700
const CONFETTI_COLORS = ['#ff6f9f', '#ffc933', '#35c99a', '#4aa3ff', '#b36bff', '#ff9a3c']

export interface Effects {
  /** 果凍爆開：碎片加星光 */
  burst: (x: number, y: number, color: string) => void
  /** 只撒星光 */
  sparkle: (x: number, y: number) => void
  label: (text: string, x: number, y: number) => void
  confetti: (width: number) => void
  update: (dt: number) => void
  draw: (g: CanvasRenderingContext2D) => void
  clear: () => void
}

function starPath(g: CanvasRenderingContext2D, r: number): void {
  g.beginPath()
  g.moveTo(0, -r)
  g.quadraticCurveTo(0, 0, r, 0)
  g.quadraticCurveTo(0, 0, 0, r)
  g.quadraticCurveTo(0, 0, -r, 0)
  g.quadraticCurveTo(0, 0, 0, -r)
}

export function createEffects(rng: Random): Effects {
  let particles: Particle[] = []
  let labels: Label[] = []
  const between = (min: number, max: number): number => min + rng.next() * (max - min)

  const add = (p: Omit<Particle, 'age' | 'angle'>): void => {
    if (particles.length >= MAX_PARTICLES) particles.shift()
    particles.push({ ...p, age: 0, angle: between(0, Math.PI * 2) })
  }

  const sparkle = (x: number, y: number): void => {
    add({
      kind: 'star',
      x: x + between(-24, 24),
      y: y + between(-24, 24),
      vx: between(-60, 60),
      vy: between(-90, 10),
      gravity: 60,
      size: between(9, 17),
      color: rng.next() < 0.5 ? '#ffffff' : '#ffd84a',
      spin: between(-3, 3),
      life: between(0.45, 0.75),
    })
  }

  return {
    sparkle,
    burst(x, y, color) {
      for (let i = 0; i < 9; i++) {
        const direction = between(0, Math.PI * 2)
        const speed = between(90, 300)
        add({
          kind: 'chunk',
          x,
          y,
          vx: Math.cos(direction) * speed,
          vy: Math.sin(direction) * speed - 120,
          gravity: 850,
          size: between(5, 13),
          color,
          spin: between(-9, 9),
          life: between(0.45, 0.8),
        })
      }
      sparkle(x, y)
      sparkle(x, y)
    },
    label(text, x, y) {
      labels.push({ text, x, y, age: 0 })
    },
    confetti(width) {
      for (let i = 0; i < 190; i++) {
        add({
          kind: 'ribbon',
          x: between(0, width),
          y: between(-240, 40),
          vx: between(-60, 60),
          vy: between(170, 380),
          gravity: 60,
          size: between(9, 17),
          color: rng.pick(CONFETTI_COLORS),
          spin: between(-8, 8),
          life: between(2.6, 3.8),
        })
      }
    },
    update(dt) {
      particles.forEach((p) => {
        p.age += dt
        p.vy += p.gravity * dt
        p.x += p.vx * dt
        p.y += p.vy * dt
        p.angle += p.spin * dt
      })
      particles = particles.filter((p) => p.age < p.life)
      labels.forEach((l) => (l.age += dt))
      labels = labels.filter((l) => l.age < LABEL_LIFE)
    },
    draw(g) {
      for (const p of particles) {
        const left = 1 - p.age / p.life
        g.save()
        g.globalAlpha = Math.min(1, left * 2.5)
        g.translate(p.x, p.y)
        g.rotate(p.angle)
        g.fillStyle = p.color
        if (p.kind === 'star') {
          starPath(g, p.size * (0.5 + left * 0.7))
          g.shadowColor = '#ffb000'
          g.shadowBlur = 8
          g.fill()
        } else if (p.kind === 'chunk') {
          const s = p.size * (0.4 + left * 0.6)
          g.beginPath()
          g.roundRect(-s / 2, -s / 2, s, s, s * 0.4)
          g.fill()
          g.fillStyle = 'rgba(255,255,255,0.65)'
          g.fillRect(-s * 0.25, -s * 0.28, s * 0.25, s * 0.2)
        } else {
          // 彩帶翻面：用寬度變化模擬
          const w = p.size * Math.cos(p.age * 9 + p.angle)
          g.fillRect(-w / 2, -p.size * 0.3, w, p.size * 0.6)
        }
        g.restore()
      }
      g.save()
      g.font = '46px "Lilita One", sans-serif'
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.lineJoin = 'round'
      g.lineWidth = 9
      g.strokeStyle = '#7d1243'
      g.fillStyle = '#fff3a8'
      for (const l of labels) {
        const t = l.age / LABEL_LIFE
        const y = l.y - 70 * (1 - (1 - t) ** 3)
        g.globalAlpha = Math.min(1, (1 - t) * 2.5)
        g.strokeText(l.text, l.x, y)
        g.fillText(l.text, l.x, y)
      }
      g.restore()
    },
    clear() {
      particles = []
      labels = []
    },
  }
}
