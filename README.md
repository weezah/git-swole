# git-swole

Get swole while Claude cooks. git-swole is a Claude Code mod that turns the time you spend waiting on Claude into short exercise breaks: a few push-ups, some squats, a stretch, a glass of water. It spreads the work across your whole body during the day, tracks your sets and keeps a streak. Yes, it talks like a gym bro. Light weight, baby.

Everything stays on your computer, in `~/.git-swole`.

## Setup

### Install

In a Claude Code terminal session:

```
/plugin install git-swole --marketplace weezah/git-swole
```

Answer `y` to add the marketplace, then press Enter for the user scope. From a shell instead:

```
claude plugin install git-swole --marketplace weezah/git-swole
```

In the Claude desktop app (Code tab): click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `weezah/git-swole`, then **Add plugin**.

Prefer two steps? Add the marketplace first, then install from it:

```
/plugin marketplace add weezah/git-swole
/plugin install git-swole@git-swole
```

Installed at the user scope, it runs in every Claude Code session on your computer, terminal and desktop app alike. They all share the same workout, so you never get double sets. Start a new session after installing to see the pane.

### Update or uninstall

```
claude plugin marketplace update git-swole   # fetch the latest from GitHub
claude plugin update git-swole               # install it
claude plugin uninstall git-swole            # remove the mod
```

Restart your Claude sessions after an update. Uninstalling keeps your data in `~/.git-swole`; delete that folder too if you want a clean slate.

### First run

The git-swole pane opens next to the chat. Pick:
- your **goal**: build muscle, general fitness or move more
- your **level**: beginner, intermediate or advanced
- your **limits**: no floor work, no equipment, no jumping
- a **plan**: the premade one for your goal, or "design your own" (Claude drafts one, you review it)
- your **pacing**: every 40 minutes by default

That's it. Keep working with Claude and a set shows up when it's due.

### Run from a local copy (for hacking on it)

Uninstall the marketplace version first, or the mod loads twice.

```
git clone https://github.com/weezah/git-swole.git ~/git-swole
claude --plugin-dir ~/git-swole
```

Or load it in every session, desktop app included, by adding it to `~/.claude/settings.json`:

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

Don't see the pane? Run `/swole show`. Claude Code only opens it by itself in a wide terminal (144 columns or more), so on a narrower window you open it with the command. While it's hidden, a set shows up as a short message instead, and the commands below work too.

## Commands

| Command | Does |
| --- | --- |
| `/swole` | today's gains report |
| `/swole show` | open the git-swole pane |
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
- **Settings:** edit `~/.git-swole/config.json` (run `/swole config` to see it). Changes apply on your next prompt.
- **Safety:** these are light bodyweight moves, but listen to your body. Use the limits and the notes in setup for anything that hurts. Desk-edge dips need a sturdy desk, never a rolling chair.

## More

Pacing modes, file formats, editing your plan by hand, development and testing: see [docs/reference.md](docs/reference.md).

## License

The BRO License (Be Rad, Obviously): MIT's terms with the one condition dropped. Use it, change it, sell it, no strings, not even leg day. No warranty, and the exercise is at your own risk. See [LICENSE](LICENSE).
