// The contract must be self-contained (no imports), so the domain shapes of
// src/core/types.ts are mirrored here under Workout* names. Keep in step.
declare module 'claude-code' {
  type WorkoutGroup = 'push' | 'pull' | 'legs' | 'core' | 'mobility' | 'cardio'
  type WorkoutUnit = 'reps' | 'seconds'
  type WorkoutLevel = 'beginner' | 'intermediate' | 'advanced'
  type WorkoutGoal = 'build-muscle' | 'general-fitness' | 'move-more'

  type WorkoutExercise = {
    id: string
    name: string
    glyph: string
    group: WorkoutGroup
    unit: WorkoutUnit
    base: Record<WorkoutLevel, number>
    tags: ('floor' | 'equipment' | 'jumping' | 'standing' | 'desk-friendly')[]
  }
  type WorkoutPlan = {
    version: 1
    goal: WorkoutGoal
    level: WorkoutLevel
    source: 'premade' | 'custom'
    exercises: WorkoutExercise[]
    groupWeights: Partial<Record<WorkoutGroup, number>>
    dailySets: number
  }
  type WorkoutConfig = {
    version: 1
    goal: WorkoutGoal
    level: WorkoutLevel
    limits: ('no-floor' | 'no-equipment' | 'no-jumping')[]
    notes: string
    pacing:
      | { mode: 'prompts'; everyN: number }
      | { mode: 'time'; minutes: number }
      | { mode: 'long-task'; seconds: number }
    dailyCap: number | null
    snoozeMinutes: number
    water: { intervalMinutes: number; target: number }
    streakThreshold: number
    progression: boolean | null
    dayStartsAtHour: number
  }
  type WorkoutState = {
    version: 1
    day: string
    pending: {
      exerciseId: string
      group: WorkoutGroup
      amount: number
      unit: WorkoutUnit
      shownAt: number
      snoozedUntil: number | null
    } | null
    lastResolvedAt: number | null
    promptsSinceLast: number
    resolvedToday: number
    doneByGroup: Partial<Record<WorkoutGroup, number>>
    lastGroup: WorkoutGroup | null
    lastDoneAt: Record<string, number>
    progress: Record<string, number>
    lastProgressionDay: string | null
    water: { count: number; lastAt: number | null; remindedAt: number | null }
    pausedDay: string | null
    summaryOfferedFor: string | null
    summaryDueFor: string | null
    usageLoggedDay: string | null
    lastProgression: { id: string; from: number; to: number; day: string }[]
    progressLevel: WorkoutLevel | null
  }
  type WorkoutSnapshot = {
    state: WorkoutState
    plan: WorkoutPlan
    config: WorkoutConfig
    streak: number
    notice: string | null
    view: 'today' | 'summary' | 'onboarding' | 'review'
    summaryDay: string | null
  } | null

  // Onboarding form, draft plan and flags: session-only, never written to disk.
  type WorkoutOnboarding = {
    goal: WorkoutGoal
    level: WorkoutLevel
    limits: ('no-floor' | 'no-equipment' | 'no-jumping')[]
    notes: string
    pacingMode: 'prompts' | 'time' | 'long-task'
    pacingValue: number
    pacingText: string
    pacingHint: string | null
    dailyCap: number | null
    waterInterval: number
    waterTarget: number
    numberTexts: Record<'dailyCap' | 'waterInterval' | 'waterTarget', string>
    numberHints: Partial<Record<'dailyCap' | 'waterInterval' | 'waterTarget', string>>
    planChoice: 'premade' | 'custom' | 'keep'
    working: boolean
    draft: WorkoutPlan | null
    fellBack: boolean
    errors: string[]
    confirmGoal: boolean
  } | null

  interface PluginState {
    'workout-breaks': { snapshot: Shaped<WorkoutSnapshot>; onboarding: Shaped<WorkoutOnboarding> }
  }
}
