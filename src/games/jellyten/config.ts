/** 果凍十消的可調參數：時間與道具次數都集中在這裡 */

export type ModeId = 'easy' | 'normal' | 'hard' | 'endless'

export interface ModeConfig {
  id: ModeId
  label: string
  /** 限時秒數；null 表示不限時 */
  seconds: number | null
  /** 提示次數 */
  hints: number
}

export const MODES: readonly ModeConfig[] = [
  { id: 'easy', label: '簡單', seconds: 180, hints: 3 },
  { id: 'normal', label: '普通', seconds: 120, hints: 2 },
  { id: 'hard', label: '困難', seconds: 75, hints: 1 },
  { id: 'endless', label: '無限', seconds: null, hints: 3 },
]

/** 每局「去除」次數 */
export const REMOVE_USES = 1
/** 每局「洗牌」次數 */
export const SHUFFLE_USES = 1
/** 提示高亮持續秒數 */
export const HINT_SECONDS = 3
/** 剩下幾秒開始變色提醒 */
export const WARNING_SECONDS = 30
/** 最後幾秒每秒滴答 */
export const TICK_SECONDS = 10
