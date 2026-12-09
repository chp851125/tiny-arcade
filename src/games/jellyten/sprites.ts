/**
 * 果凍外觀：用 SVG 定義，再依目前畫面解析度預先畫成 canvas 快取（含數字）。
 */

interface Shade {
  light: string
  base: string
  deep: string
}

const shade = (hue: number, l: number): Shade => ({
  light: `hsl(${hue} 100% ${l + 16}%)`,
  base: `hsl(${hue} 92% ${l}%)`,
  deep: `hsl(${hue - 4} 72% ${l - 15}%)`,
})

/** 同一個粉紅色系的細微色差 */
export const SHADES: readonly Shade[] = [
  shade(338, 69),
  shade(343, 72),
  shade(332, 70),
  shade(348, 70),
  shade(336, 74),
  shade(327, 68),
]

const BODY = 'M50 7C79 7 92 17 92 46C93 76 83 90 50 90S7 76 8 46C8 17 21 7 50 7Z'

function jellySvg({ light, base, deep }: Shade): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="256" height="256">
<defs>
<radialGradient id="s"><stop offset="0" stop-color="#7a1f4a" stop-opacity=".38"/><stop offset="1" stop-color="#7a1f4a" stop-opacity="0"/></radialGradient>
<linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${light}" stop-opacity=".96"/><stop offset=".5" stop-color="${base}" stop-opacity=".94"/><stop offset="1" stop-color="${deep}" stop-opacity=".97"/></linearGradient>
<radialGradient id="g" cx=".5" cy=".78" r=".55"><stop offset="0" stop-color="#ffe3ee" stop-opacity=".75"/><stop offset="1" stop-color="#ffe3ee" stop-opacity="0"/></radialGradient>
<linearGradient id="h" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".95"/><stop offset="1" stop-color="#fff" stop-opacity=".15"/></linearGradient>
</defs>
<ellipse cx="50" cy="89" rx="45" ry="11" fill="url(#s)"/>
<path d="${BODY}" fill="url(#b)" stroke="${deep}" stroke-width="2.5"/>
<path d="${BODY}" fill="url(#g)" transform="translate(7 8) scale(.86)"/>
<path d="M20 70Q27 83 50 83T80 70" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="4.5" stroke-linecap="round"/>
<path d="M17 40C17 21 29 14 48 14C52 14 53 19 47 21C33 24 26 29 24 41C23 47 17 47 17 40Z" fill="url(#h)"/>
<circle cx="21" cy="55" r="3.2" fill="#fff" fill-opacity=".7"/>
<ellipse cx="78" cy="30" rx="3" ry="6" transform="rotate(-30 78 30)" fill="#fff" fill-opacity=".4"/>
</svg>`
}

export interface SpriteCache {
  /** 取得一顆果凍的 sprite；pixels 是目前一格在畫布上的實際像素寬 */
  get: (digit: number, shadeIndex: number, pixels: number) => HTMLCanvasElement
  /** 丟掉所有快取（畫布內容被瀏覽器清掉時使用） */
  invalidate: () => void
  destroy: () => void
}

export function createSpriteCache(onReady: () => void): SpriteCache {
  const cache = new Map<string, HTMLCanvasElement>()
  let size = 0
  let alive = true

  const refresh = (): void => {
    if (!alive) return
    cache.clear()
    onReady()
  }

  const images = SHADES.map((s) => {
    const image = new Image()
    image.onload = refresh
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(jellySvg(s))}`
    return image
  })
  // 網頁字型載入後重畫數字
  void document.fonts.load('40px "Lilita One"', '123456789').then(refresh, () => {})

  const paint = (digit: number, shadeIndex: number, pixels: number): HTMLCanvasElement => {
    const canvas = document.createElement('canvas')
    canvas.width = pixels
    canvas.height = pixels
    const g = canvas.getContext('2d')
    if (!g) return canvas
    const k = pixels / 100
    const colors = SHADES[shadeIndex] as Shade
    const image = images[shadeIndex]
    if (image?.complete && image.naturalWidth > 0) {
      g.drawImage(image, 0, 0, pixels, pixels)
    } else {
      // 圖片還沒好之前的替代外觀
      g.fillStyle = colors.base
      g.beginPath()
      g.roundRect(8 * k, 8 * k, 84 * k, 82 * k, 30 * k)
      g.fill()
    }
    g.font = `${60 * k}px "Lilita One", "Arial Rounded MT Bold", sans-serif`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.lineJoin = 'round'
    g.lineWidth = 11 * k
    g.strokeStyle = '#7d1243'
    const x = 50 * k
    const y = 53 * k
    g.strokeText(String(digit), x, y + 2.5 * k)
    g.strokeText(String(digit), x, y)
    g.fillStyle = '#ffffff'
    g.fillText(String(digit), x, y)
    return canvas
  }

  return {
    get(digit, shadeIndex, pixels) {
      if (pixels !== size) {
        size = pixels
        cache.clear()
      }
      const key = `${digit}-${shadeIndex}`
      let sprite = cache.get(key)
      if (!sprite) {
        sprite = paint(digit, shadeIndex, pixels)
        cache.set(key, sprite)
      }
      return sprite
    },
    invalidate() {
      cache.clear()
    },
    destroy() {
      alive = false
      images.forEach((image) => (image.onload = null))
      cache.clear()
    },
  }
}
