# workout-breaks

A Claude Code mod that turns waiting on Claude into short exercise breaks. A Workout pane sits beside the chat and offers one small set at a time (push-ups, squats, stretches and so on), paced by how you use Claude. It tracks sets, water, a daily streak and optional progression. All data stays local in `~/.claude-workout`.

## Run

One line per terminal tab (multiple tabs share the same data):

```
claude --plugin-dir /path/to/git-swole
```

Open or hide the Workout pane from the pane tab switcher (ctrl+x tab, as shown in the toast text). When the pane is hidden, a new set shows as a text toast instead.

## Onboarding

On first run, `/workout setup` (or the pane itself) asks for goal, level, limits and pacing, then offers either:

- **Premade plan**: built locally from the exercise library. No model call.
- **Design your own**: one model call to draft a custom plan. What is sent to Claude: your goal, level, limits and your free-text note. Nothing else (no history, no files, no paths). The result is validated and you review it before it is used.

## Pane controls

| Key | Action |
| --- | --- |
| `d` | done |
| `s` | snooze |
| `k` | skip |
| `w` | log a glass of water |

A legend line in the pane shows the keys (terminals have no hover tooltips).

## Commands

`/workout <subcommand>` (no subcommand = `today`):

| Subcommand | Effect |
| --- | --- |
| `today` | today's summary |
| `history [N]` | last N days (default 7, max 90) |
| `water` | log a glass of water |
| `pause` | pause for the rest of today |
| `resume` | resume after a pause |
| `setup` | open setup in the Workout pane |
| `config` | show the config file path and its values |
| `done` | mark the current set done |
| `skip` | skip the current set |
| `snooze` | snooze the current set |

`done`, `skip` and `snooze` reply "Nothing pending" if no set is showing.

## Behavior

- **Pacing modes**: `time` (every N minutes of use, default **40**), `prompts` (every N prompts), `long-task` (when a Claude turn runs longer than N seconds).
- **Snooze**: 10 minutes by default.
- **Daily cap**: the plan's daily set target (8 for build-muscle and general-fitness, 12 for move-more) unless `dailyCap` is set.
- **Water**: reminder every 60 minutes, target 8 glasses.
- **Streak**: a day counts when at least 50% of the cap is done. Days off and paused days are neutral (they neither extend nor break the streak).
- **Progression**: +10% per step (at least +1 rep or +5 s). On by default for the build-muscle goal only; set `progression` to `true` or `false` to override.
- **Day start**: 04:00 local time.

## Files

All in `~/.claude-workout/`:

- `config.json`: your settings (goal, level, limits, notes, pacing, dailyCap, snoozeMinutes, water, streakThreshold, progression, dayStartsAtHour). Edits apply on your next prompt. Invalid fields fall back to defaults.
- `plan.json`: the exercise plan.
- `state.json`: current set, counters, water, progress (managed by the mod; don't edit while running).
- `history-YYYY-MM.jsonl`: one event per line (`shown`, `done`, `skip`, `snooze`, `water`, `pause`, `usage`), one file per month.

### plan.json format

Another Claude chat can edit this file for you. Edits are validated, and an invalid plan falls back to the premade plan (with a notice line in the pane).

```json
{
  "version": 1,
  "goal": "build-muscle",
  "level": "intermediate",
  "source": "custom",
  "dailySets": 8,
  "groupWeights": { "push": 2, "pull": 1, "legs": 2, "core": 1, "mobility": 1 },
  "exercises": [
    {
      "id": "desk-pushup",
      "name": "Desk push-ups",
      "glyph": "💪",
      "group": "push",
      "unit": "reps",
      "base": { "beginner": 8, "intermediate": 15, "advanced": 25 },
      "tags": ["standing", "desk-friendly"]
    }
  ]
}
```

- `goal`: `build-muscle` | `general-fitness` | `move-more`. `level`: `beginner` | `intermediate` | `advanced`. `source`: `premade` | `custom`.
- `group`: `push` | `pull` | `legs` | `core` | `mobility` | `cardio`. The plan must cover at least 3 groups.
- `unit`: `reps` (1 to 50) or `seconds` (5 to 120); all three `base` values must fit the unit's range.
- `tags`: any of `floor`, `equipment`, `jumping`, `standing`, `desk-friendly`. Your configured limits (`no-floor`, `no-equipment`, `no-jumping`) are respected.

## Known limits

- Terminal has no hover tooltips; the pane uses hotkeys plus a legend line.
- Toasts are text-only.
- Slash commands do not count as prompts for pacing.
- An ignored water reminder does not repeat until you drink.

## Development

```
claude plugin validate .        # manifest and hooks (warnings about icon/author are fine)
claude plugin test .            # all tests in tests/
npx -y -p typescript@5 tsc -p . # type-check
```

Type-check needs `.claude-plugin/types/claude-code/index.d.ts` (gitignored). If missing, copy the engine's bundled `types/claude-code.d.ts` there (path is in the plugin-authoring skill docs).

## Manual check

Not automated; run it yourself. First back up any existing data: `mv ~/.claude-workout ~/.claude-workout.bak` (restore afterwards).

1. Open two terminal tabs (A and B), each running `claude --plugin-dir /path/to/git-swole`. Onboarding appears. Pick a premade plan with pacing "every 1 prompt".
2. [ ] Send a prompt in tab A. The set appears in both panes within 3 s.
3. [ ] Press `d` in tab B. Both panes clear and Sets goes to 1/8. Exactly one `done` line is added to `~/.claude-workout/history-YYYY-MM.jsonl` for the current month.
4. [ ] Hide the pane in tab A, then send a prompt. You get one toast. `/workout done` clears the set.
5. [ ] Write `{` into `~/.claude-workout/plan.json` and send a prompt. The notice line appears, the premade plan is used, and nothing crashes.
6. [ ] Restore your data: `rm -rf ~/.claude-workout && mv ~/.claude-workout.bak ~/.claude-workout`.
