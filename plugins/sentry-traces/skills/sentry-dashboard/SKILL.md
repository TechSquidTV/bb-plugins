---
name: sentry-dashboard
description: Create or update a "bb Agents" dashboard in Sentry that charts the bb agent traces the Sentry Traces plugin sends - cost, tokens, conversations, turns, tool calls and failures, context fullness, rate limits, subagents and workflow runs. Use when the user wants a Sentry dashboard, charts or a cost overview for their bb agents, or wants to change that dashboard's widgets.
---

# Sentry dashboard for bb agents

`create-dashboard.sh` in this skill's folder builds a 29-widget Sentry
dashboard from `dashboard.json` and the project the Sentry Traces plugin sends to. It
complements Sentry's own AI Agents dashboards with what only bb sends: turn
causes and status, per-turn time on model and tools, command categories,
context fullness, rate limits, compactions, subagents, workflow runs,
reasoning level, permission mode and projects.

## Before you run it

- The plugin must be sending (`bb sentry-traces status` shows `Sending: yes`).
  Without traces in the project, every widget is empty.
- The [Sentry CLI](https://cli.sentry.dev) must be installed and logged in
  with a user token (`sentry auth status`). Org tokens only have `org:ci` and
  cannot write dashboards. `jq` must be installed.
- You need the organization and project slugs that receive the traces.
  `bb sentry-traces status` shows the DSN host and project id. If the user
  doesn't know the slugs, `sentry project list <org>/` lists them.

## Run it

```bash
"<skill-dir>/create-dashboard.sh" <org>/<project>
"<skill-dir>/create-dashboard.sh" <org>/<project> --title "My agents"
"<skill-dir>/create-dashboard.sh" <org>/<project> --dry-run
```

It prints the dashboard URL. A dashboard with the same title in the org is
updated in place: its widgets are replaced by the ones in `dashboard.json`,
and edits made in Sentry's UI are lost. Tell the user that before you
re-run it on a dashboard they have edited, or use another `--title`.
`--dry-run` prints the request body and changes nothing.

Creating the dashboard writes to the user's Sentry organization, so run it
when they ask for the dashboard, not as a check.

## Change the widgets

Edit `dashboard.json` and run the script again. Each widget has:

| Key | Meaning |
| --- | --- |
| `title`, `description` | Shown on the widget. |
| `display` | `big_number`, `line`, `area`, `bar` (over time), `categorical_bar` (one bar per group) or `table`. |
| `where` | Span search filter, such as `bb.agent.role:turn`. |
| `columns` | Group-by attributes. Optional. |
| `aggregates` | Functions such as `count()`, `sum(gen_ai.cost.total_tokens)`, `failure_rate()`, or `equation\|<expression>`. |
| `sort`, `limit` | Order, such as `-count()`, and number of groups. A table shows at most 20 rows. |
| `layout` | `[x, y, width, height]` on Sentry's 6-column grid. |
| `fields` | The table's columns in display order: every column and aggregate, in any order. Optional; by default the group columns come first. |
| `labels` | Column names for this widget, over the top-level `labels`. Optional. |

The top-level `labels` map names columns and functions the same way in every
widget, such as `"sum(gen_ai.cost.total_tokens)": "Cost (USD)"`. A column with
no label shows its query, such as `sum(gen_ai.usage.total_tokens)`. Give
`count()` a label per widget, since what it counts differs: turns, calls or
runs.

The top-level `filters` lists span attributes that get a dropdown in the
dashboard's filter bar: `bb.project.name` and `bb.project.id`, to show one bb
project. Each dropdown starts empty, so the dashboard shows every project. The
plugin sends project names only with content capture on; without it, filter by
`bb.project.id` and match the ids with `bb project list`.

Sentry's rules for the body:

- A dashboard holds at most 29 widgets.
- Sentry reads the plugin's numeric `bb.*` attributes, and
  `gen_ai.context.utilization`, as text unless the query names the type:
  `avg(tags[bb.turn.tool_calls,number])`, and in a filter
  `has:tags[gen_ai.context.utilization,number]`.
- Cost and tokens are on `chat` spans (`gen_ai.operation.type:ai_client`),
  not on the turn's `invoke_agent` span. Turn totals (`bb.turn.*`) are on
  turn spans (`bb.agent.role:turn`).
- A table can only sort on a column it shows. Time aggregates such as
  `max(timestamp)` show as Unix seconds, not dates.
- `sentry dashboard widget add` takes neither equations nor
  `failure_rate()`. The script posts the whole dashboard through
  `sentry api` instead.

Check a widget's query before you add it:

```bash
sentry explore <org>/<project> --dataset spans --period 14d \
  -F bb.provider.id -F "count()" -q "bb.agent.role:turn" --sort "-count()"
```

The plugin's `docs/attributes.md` lists every attribute it sends, with
example queries.
