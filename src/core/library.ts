import type { Exercise, Group, Tag, Unit } from './types'

function ex(id: string, name: string, glyph: string, group: Group, unit: Unit,
  base: [number, number, number], tags: Tag[]): Exercise {
  return { id, name, glyph, group, unit,
    base: { beginner: base[0], intermediate: base[1], advanced: base[2] }, tags }
}

const DS: Tag[] = ['standing', 'desk-friendly']

export const LIBRARY: readonly Exercise[] = [
  // push
  ex('desk-pushup', 'Desk push-ups', '💪', 'push', 'reps', [8, 15, 25], DS),
  ex('wall-pushup', 'Wall push-ups', '🧱', 'push', 'reps', [10, 18, 30], DS),
  ex('pushup', 'Push-ups', '🏋', 'push', 'reps', [5, 12, 25], ['floor']),
  // Needs a fixed desk edge: never a rolling office chair, so not desk-friendly.
  ex('tricep-dip', 'Desk-edge dips (sturdy desk)', '🪑', 'push', 'reps', [5, 10, 18], ['equipment']),
  // pull
  ex('towel-row', 'Towel rows', '🧻', 'pull', 'reps', [8, 12, 20], ['standing', 'equipment']),
  ex('scap-squeeze', 'Shoulder blade squeezes', '🔙', 'pull', 'reps', [10, 15, 25], DS),
  ex('doorframe-row', 'Doorframe rows', '🚪', 'pull', 'reps', [6, 10, 16], ['standing']),
  ex('superman', 'Supermans', '🦸', 'pull', 'reps', [8, 12, 20], ['floor']),
  ex('band-pull-apart', 'Band pull-aparts', '🎗', 'pull', 'reps', [10, 15, 25], ['standing', 'equipment', 'desk-friendly']),
  // legs
  ex('squat', 'Bodyweight squats', '🦵', 'legs', 'reps', [10, 18, 30], DS),
  ex('calf-raise', 'Calf raises', '🦶', 'legs', 'reps', [15, 25, 40], DS),
  ex('lunge', 'Reverse lunges', '🚶', 'legs', 'reps', [6, 10, 16], ['standing']),
  ex('wall-sit', 'Wall sit', '🧘', 'legs', 'seconds', [20, 40, 75], DS),
  ex('glute-bridge', 'Glute bridges', '🌉', 'legs', 'reps', [10, 18, 28], ['floor']),
  ex('jump-squat', 'Jump squats', '🦘', 'legs', 'reps', [6, 12, 20], ['standing', 'jumping']),
  // core
  ex('plank', 'Plank', '📏', 'core', 'seconds', [20, 40, 75], ['floor']),
  ex('dead-bug', 'Dead bugs', '🐞', 'core', 'reps', [8, 14, 22], ['floor']),
  ex('standing-crunch', 'Standing knee crunches', '🪢', 'core', 'reps', [10, 16, 26], DS),
  ex('seated-twist', 'Seated torso twists', '🌀', 'core', 'reps', [10, 16, 26], ['desk-friendly']),
  ex('hollow-hold', 'Hollow hold', '🛶', 'core', 'seconds', [10, 25, 45], ['floor']),
  ex('standing-oblique', 'Standing side crunches', '↔', 'core', 'reps', [10, 16, 24], DS),
  // mobility
  ex('neck-roll', 'Neck rolls', '🔄', 'mobility', 'seconds', [20, 30, 45], DS),
  ex('shoulder-roll', 'Shoulder rolls', '🤷', 'mobility', 'reps', [10, 15, 20], DS),
  ex('hip-flexor-stretch', 'Hip flexor stretch', '🧎', 'mobility', 'seconds', [20, 40, 60], ['standing']),
  ex('cat-cow', 'Cat-cow', '🐈', 'mobility', 'reps', [8, 12, 18], ['floor']),
  ex('chest-opener', 'Doorway chest stretch', '🙆', 'mobility', 'seconds', [20, 35, 60], DS),
  ex('wrist-stretch', 'Wrist and forearm stretch', '✋', 'mobility', 'seconds', [15, 30, 45], DS),
  // cardio
  ex('march', 'Marching in place', '🥁', 'cardio', 'seconds', [30, 60, 90], DS),
  ex('high-knees', 'High knees', '🏃', 'cardio', 'seconds', [20, 40, 60], ['standing']),
  ex('shadow-box', 'Shadow boxing', '🥊', 'cardio', 'seconds', [30, 60, 90], ['standing']),
  ex('jumping-jacks', 'Jumping jacks', '⭐', 'cardio', 'seconds', [20, 40, 60], ['standing', 'jumping']),
  ex('burpee', 'Burpees', '🔥', 'cardio', 'reps', [4, 8, 15], ['floor', 'jumping']),
]
