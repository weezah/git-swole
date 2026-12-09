# git-swole reference

A Claude Code mod that turns waiting on Claude into short exercise breaks, in full gym-bro mode (self-aware parody; no pain, no gain, hydrate or diedrate). A git-swole pane sits beside the chat and offers one small set at a time (push-ups, squats, stretches and so on), paced by how you use Claude. It tracks sets, water, a daily streak and optional progression. All data stays local in `~/.git-swole`.

## Run

One line per terminal tab (multiple tabs share the same data):

```
claude --plugin-dir /path/to/git-swole
```

The pane opens by itself when a session starts, but Claude Code only shows a pane opened that way on a terminal of at least 144 columns (110 once you have opened it yourself). On a narrower terminal, run `/swole show`: a pane you open with a command shows at any width (beside the chat in the fullscreen layout from 110 columns, else above the prompt). When the pane is hidden, a new set shows as a text toast instead; the toast goes away once that set is done, skipped or replaced.

The pane updates itself every minute even when nothing else happens: the "Next set in N min" countdown, a snooze running out (the set comes back) and the switch to a new day at 04:00.

## Onboarding

On first run, `/swole setup` (or the pane itself) asks for goal, level, limits and pacing, then offers either:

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

Example replies: `✓ 12 Push-ups done. Light weight, baby!`, `Skipped Push-ups. Skipping is a choice, bro. A weak one.`, `💧 3 / 8. Hydrate or diedrate, bro.` Set toast: `12 Push-ups, bro. The gains won't make themselves — /swole show to open the git-swole pane, or /swole done`.

`/swole <subcommand>` (no subcommand = `today`):

| Subcommand | Effect |
| --- | --- |
| `today` | today's summary (same layout as the daily summary) |
| `history [N]` | last N days (default 7, max 90) |
| `water` | log a glass of water |
| `pause` | pause for the rest of today |
| `resume` | resume after a pause |
| `setup` | open setup in the git-swole pane |
| `config` | show the config file path and its values |
| `show` | open the git-swole pane |
| `done` | mark the current set done |
| `skip` | skip the current set |
| `snooze` | snooze the current set |
| `next` | give me another set now, ignoring the timer and the daily cap; ends a pause |

`done`, `skip` and `snooze` reply "Nothing pending, bro. Go hydrate." if no set is showing. `done` and `skip` also work on a snoozed set (finish it early); `snooze` on a snoozed set replies "Already snoozed, bro...". `next` keeps a set that is already showing, brings a snoozed set back early, and otherwise picks a new one (sets past the daily cap still count in your totals).

## Daily summary

Shown once at your first prompt of a new day, for your last active day (a day you never used Claude doesn't replace it), and any time with `/swole today`. It lists sets per exercise, water, skipped and snoozed counts, a week strip, your streak, and any progression change made when that day ended:

```
Gains this week: T ✓  W ✗  T –  F ✓  S –  S –  M ✓
3-day streak. Unstoppable. Possibly unhinged.

Next: Desk push-ups 12 → 13. Progressive overload, bro.
```

The week strip is the 7 days ending on the summary day, oldest first, by weekday initial, with the same marks as `/swole history`: ✓ counted, ✗ missed (a day you used Claude but stayed under the threshold), – neutral (no usage, paused, or today so far).

## Behavior

- **Pacing modes**: `time` (every N minutes of use, default **40**), `prompts` (every N prompts), `long-task` (when a Claude turn runs longer than N seconds).
- **Snooze**: 10 minutes by default.
- **Daily cap**: the plan's daily set target (8 for build-muscle and general-fitness, 12 for move-more) unless `dailyCap` is set.
- **Water**: reminder every 60 minutes, target 8 glasses.
- **Streak**: a day counts when at least 50% of the cap is done (also on a day you paused, if you got there). Days off and paused days under the threshold are neutral (they neither extend nor break the streak).
- **Progression**: at most once a week, an exercise goes up +10% (at least +1 rep or +5 s) when every set of it shown in the past 7 days was done: at least 2 shown, none skipped, none left undone. Never above the unit's limit. On by default for the build-muscle goal only; set `progression` to `true` or `false` to override. Changing your level resets progression.
- **Day start**: 04:00 local time.

## Files

All in `~/.git-swole/`:

- `config.json`: your settings (goal, level, limits, notes, pacing, dailyCap, snoozeMinutes, water, streakThreshold, progression, dayStartsAtHour). Edits apply on your next prompt (or within a minute in an open pane). Invalid fields fall back to defaults. `config.json` is the authority for goal, level and limits:
  - with a **premade** plan, changing `goal`, `level` or `limits` rebuilds the premade plan to match and saves it to `plan.json`;
  - with a **custom** plan, the plan's exercises are kept and amounts use the `level` in `config.json` (the `level` inside `plan.json` is ignored). If the plan no longer fits your `limits`, it is still used and the pane shows "Your custom plan doesn't fit your limits, bro — run /swole setup";
  - changing `level` resets progression.
- `plan.json`: the exercise plan. If you hand-edit a premade plan, set `"source": "custom"` so it isn't rebuilt when goal, level or limits change.
- `state.json`: current set, counters, water, progress (managed by the mod; don't edit while running).
- `history-YYYY-MM.jsonl`: one event per line (`shown`, `done`, `skip`, `snooze`, `water`, `pause`, `usage`), one file per month.

### plan.json format

Another Claude chat can edit this file for you (ask it to set `"source": "custom"`). Edits are validated, and an invalid plan falls back to the premade plan (with a notice line in the pane).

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
      "glyph": "*",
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
- `level` is informational for custom plans: amounts use the `level` in `config.json`.
- `tags`: any of `floor`, `equipment`, `jumping`, `standing`, `desk-friendly`. Your configured limits (`no-floor`, `no-equipment`, `no-jumping`) are checked: a custom plan that breaks them is used with a notice.
- Desk-edge dips need a sturdy, fixed desk; never use a rolling office chair. They are tagged `equipment`, not `desk-friendly`.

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

### Releasing

Bump `version` in `.claude-plugin/plugin.json` with every push you want people to get. `claude plugin update git-swole` only installs a new copy when that version changes; pushing new code under the same version leaves installed copies as they were.

## Manual check

Not automated; run it yourself. First, if `~/.git-swole` exists, back it up: `mv ~/.git-swole ~/.git-swole.bak` (restore afterwards).

1. Open two terminal tabs (A and B), each running `claude --plugin-dir /path/to/git-swole`. Onboarding appears. Pick a premade plan with pacing "every 1 prompt".
2. [ ] Send a prompt in tab A. The set appears in both panes within 3 s.
3. [ ] Press `d` in tab B. Both panes clear and Sets goes to 1/8. Exactly one `done` line is added to `~/.git-swole/history-YYYY-MM.jsonl` for the current month.
4. [ ] Hide the pane in tab A, then send a prompt. You get one toast. `/swole done` clears the set.
5. [ ] Write `{` into `~/.git-swole/plan.json` and send a prompt. The notice line appears, the premade plan is used, and nothing crashes.
6. [ ] Snooze a set (`s`). The pane shows "Next set in 10 min" and counts down; after 10 minutes the set comes back without sending a prompt. `/swole done` also finishes a snoozed set early.
7. [ ] Clean up: `rm -rf ~/.git-swole`. Only if you made a backup in the first step, restore it: `mv ~/.git-swole.bak ~/.git-swole`.
