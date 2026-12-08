# git-swole

Get swole while Claude cooks. git-swole is a Claude Code mod that turns the time you spend waiting on Claude into short exercise breaks: a few push-ups, some squats, a stretch, a glass of water. It spreads the work across your whole body during the day, tracks your sets and keeps a streak. Yes, it talks like a gym bro. Light weight, baby.

Everything stays on your computer, in `~/.claude-workout`.

## Setup

1. Get the code: clone or copy this folder somewhere, e.g. `~/git-swole`.
2. Start Claude Code with the mod:

   ```
   claude --plugin-dir ~/git-swole
   ```

   Do this in every terminal tab you want it in. All tabs share the same workout, so you never get double sets.

3. The git-swole pane opens next to the chat. Pick:
   - your **goal**: build muscle, general fitness or move more
   - your **level**: beginner, intermediate or advanced
   - your **limits**: no floor work, no equipment, no jumping
   - a **plan**: the premade one for your goal, or "design your own" (Claude drafts one, you review it)
   - your **pacing**: every 40 minutes by default

That's it. Keep working with Claude and a set shows up when it's due.

### Load it every time (optional)

To skip the `--plugin-dir` flag, add the folder to `~/.claude/settings.json`:

```json
{
  "env": { "CLAUDE_CODE_PLUGIN_DIRS": "~/git-swole" }
}
```

## Daily use

When a set shows up in the pane:

| Key | Button | Does |
| --- | --- | --- |
| `d` | ✓ | done |
| `s` | ⏱ | snooze (10 min) |
| `k` | ⏭ | skip |
| `w` | + | drank a glass of water 💧 |

If the pane is hidden you get a short message instead. Open the pane with `ctrl+x tab`, or use the commands below.

## Commands

| Command | Does |
| --- | --- |
| `/swole` | today's gains report |
| `/swole next` | give me another set now (for when you want more) |
| `/swole done` / `skip` / `snooze` | act on the current set |
| `/swole water` | log a glass of water |
| `/swole history` | the last 7 days (`/swole history 30` for more) |
| `/swole pause` / `resume` | take a rest day / get back to it |
| `/swole setup` | redo the setup |
| `/swole config` | show your settings file |

## Good to know

- **Streak:** a day counts when you do at least half your daily sets. Days you don't use Claude, and paused days, don't break it.
- **Daily summary:** your first prompt of the day shows yesterday's report.
- **Getting stronger:** with the build-muscle goal, an exercise you always finish goes up a little each week.
- **Settings:** edit `~/.claude-workout/config.json` (run `/swole config` to see it). Changes apply on your next prompt.
- **Safety:** these are light bodyweight moves, but listen to your body. Use the limits and the notes in setup for anything that hurts. Desk-edge dips need a sturdy desk, never a rolling chair.

## More

Pacing modes, file formats, editing your plan by hand, development and testing: see [docs/reference.md](docs/reference.md).
