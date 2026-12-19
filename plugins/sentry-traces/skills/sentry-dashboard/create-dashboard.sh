#!/usr/bin/env bash
# Creates or updates the "bb Agents" Sentry dashboard for the project that
# receives bb agent traces. Needs the sentry CLI (logged in) and jq.
#
#   create-dashboard.sh <org>/<project> [--title <title>] [--dry-run]
#
# A dashboard with the same title is updated in place, which replaces its
# widgets. --dry-run prints the request body and sends nothing.
set -euo pipefail

usage() {
  echo "usage: $0 <org>/<project> [--title <title>] [--dry-run]" >&2
  exit 2
}

target=""
title=""
dry_run=false
while [ $# -gt 0 ]; do
  case "$1" in
    --title) [ $# -ge 2 ] || usage; title="$2"; shift 2 ;;
    --dry-run) dry_run=true; shift ;;
    -h | --help) usage ;;
    -*) usage ;;
    *) [ -z "$target" ] || usage; target="$1"; shift ;;
  esac
done
case "$target" in */?*) ;; *) usage ;; esac
org="${target%%/*}"
project="${target#*/}"
[ -n "$org" ] && [ -n "$project" ] && [ "${project#*/}" = "$project" ] || usage

for tool in sentry jq; do
  command -v "$tool" >/dev/null || { echo "$tool is required" >&2; exit 1; }
done

spec="$(dirname "$0")/dashboard.json"
title="${title:-$(jq -r .title "$spec")}"

project_id="$(sentry api "projects/$org/$project/" 2>/dev/null | jq -r '.id // empty')"
[ -n "$project_id" ] || { echo "Could not read project $org/$project. Check the slugs and 'sentry auth status'." >&2; exit 1; }

# Expands each compact widget of dashboard.json into the shape the dashboards
# API takes. A table shows its group columns, then its aggregates, unless the
# widget lists fields in its own order. labels name the columns: the top-level map for every
# widget, a widget's own labels over it. filters become the dropdowns in the
# dashboard's filter bar.
body="$(jq --arg title "$title" --argjson project "$project_id" '.labels as $labels | {
  title: $title,
  projects: [$project],
  period: "14d",
  filters: {globalFilter: [.filters[] | {dataset: "spans", tag: {key: ., name: ., kind: "tag"}, value: ""}]},
  widgets: [.widgets[] | ($labels + (.labels // {})) as $names | {
    title,
    description: (.description // null),
    displayType: .display,
    widgetType: "spans",
    interval: "1h",
    limit: (.limit // null),
    queries: [{
      name: "",
      conditions: .where,
      columns: (.columns // []),
      aggregates: .aggregates,
      fields: (.fields // ((.columns // []) + .aggregates)),
      fieldAliases: [(.fields // ((.columns // []) + .aggregates)) | .[] | $names[.] // ""],
      orderby: (.sort // "")
    }],
    layout: {x: .layout[0], y: .layout[1], w: .layout[2], h: .layout[3], minH: 1}
  }]
}' "$spec")"

if $dry_run; then
  printf '%s\n' "$body"
  exit 0
fi

existing="$(sentry api "organizations/$org/dashboards/" -f per_page=100 -f query="$title" 2>/dev/null |
  jq -r --arg title "$title" '[.[] | select(.title == $title)][0].id // empty')"

if [ -n "$existing" ]; then
  method=PUT endpoint="organizations/$org/dashboards/$existing/" verb="Updated"
else
  method=POST endpoint="organizations/$org/dashboards/" verb="Created"
fi
# sentry api exits 0 on a 4xx, so check the response for an id.
response="$(printf '%s' "$body" | sentry api "$endpoint" -X "$method" --input - 2>/dev/null || true)"
id="$(printf '%s' "$response" | jq -r '.id // empty' 2>/dev/null)"
if [ -z "$id" ]; then
  echo "Sentry refused the dashboard:" >&2
  printf '%s\n' "$response" | jq -c '.widgets // . | if type == "array" then to_entries | map(select(.value != {})) else . end' >&2
  exit 1
fi
echo "$verb dashboard $id"
sentry dashboard view "$org/$id" --json --fields url 2>/dev/null | jq -r .url
