export type Group = 'push' | 'pull' | 'legs' | 'core' | 'mobility' | 'cardio'
export const GROUPS: readonly Group[] = ['push', 'pull', 'legs', 'core', 'mobility', 'cardio']
export type Unit = 'reps' | 'seconds'
export type Level = 'beginner' | 'intermediate' | 'advanced'
export type Goal = 'build-muscle' | 'general-fitness' | 'move-more'
export type Limit = 'no-floor' | 'no-equipment' | 'no-jumping'
export type Tag = 'floor' | 'equipment' | 'jumping' | 'standing' | 'desk-friendly'

export type Exercise = { id: string; name: string; glyph: string; group: Group; unit: Unit
  base: Record<Level, number>; tags: Tag[] }
export type Plan = { version: 1; goal: Goal; level: Level; source: 'premade' | 'custom'
  exercises: Exercise[]; groupWeights: Partial<Record<Group, number>>; dailySets: number }
export type Pacing =
  | { mode: 'prompts'; everyN: number }
  | { mode: 'time'; minutes: number }
  | { mode: 'long-task'; seconds: number }
export type Config = { version: 1; goal: Goal; level: Level; limits: Limit[]; notes: string
  pacing: Pacing; dailyCap: number | null /* null = plan.dailySets */; snoozeMinutes: number
  water: { intervalMinutes: number; target: number }; streakThreshold: number
  progression: boolean | null /* null = on only for build-muscle */; dayStartsAtHour: number }
export type Pending = { exerciseId: string; group: Group; amount: number; unit: Unit
  shownAt: number; snoozedUntil: number | null }
export type State = { version: 1; day: string; pending: Pending | null
  lastResolvedAt: number | null; promptsSinceLast: number; resolvedToday: number
  doneByGroup: Partial<Record<Group, number>>; lastGroup: Group | null
  lastDoneAt: Record<string, number>; progress: Record<string, number> /* exerciseId → current amount */
  lastProgressionDay: string | null; water: { count: number; lastAt: number | null; remindedAt: number | null }
  pausedDay: string | null; summaryOfferedFor: string | null; summaryDueFor: string | null; usageLoggedDay: string | null
  /** What the latest progression step changed; `day` is the day whose summary reports it. */
  lastProgression: ProgressionStep[]
  /** The level `progress` was earned at; a different config.level resets progress. null = not yet recorded. */
  progressLevel: Level | null }
export type ProgressionStep = { id: string; from: number; to: number; day: string }
export type HistoryAction = 'shown' | 'done' | 'skip' | 'snooze' | 'water' | 'pause' | 'usage'
export type HistoryEvent = { t: number; day: string; action: HistoryAction
  exerciseId?: string; group?: Group; amount?: number; unit?: Unit }
