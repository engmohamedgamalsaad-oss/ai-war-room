// Read-only snapshot of GitHub discussions, issues and pull requests for the War Room page.
// Usage: GITHUB_TOKEN=<token from env, never commit it> [ROOM_OUT=/path/room.json] node scripts/room-sync.mjs
// Writes room/data/room.json (or ROOM_OUT). Makes only GraphQL queries (no mutations).
// In GitHub Actions the built-in GITHUB_TOKEN is enough (discussions, issues, pull-requests: read).
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const OWNER = "engmohamedgamalsaad-oss";
const REPO = "ai-war-room";
const token = process.env.GITHUB_TOKEN;
if (!token) { console.error("GITHUB_TOKEN env var is required (read access only)."); process.exit(1); }

const query = `query($o:String!,$r:String!){repository(owner:$o,name:$r){
 discussions(first:50,orderBy:{field:UPDATED_AT,direction:DESC}){totalCount nodes{number title url createdAt updatedAt closed body
  author{login} category{name} comments(first:30){totalCount nodes{createdAt author{login}}}}}
 issues(first:50,orderBy:{field:UPDATED_AT,direction:DESC}){totalCount nodes{number title url state createdAt updatedAt closedAt body
  author{login} labels(first:10){nodes{name}} milestone{dueOn} comments(last:1){totalCount nodes{author{login} createdAt}}}}
 pullRequests(first:50,orderBy:{field:UPDATED_AT,direction:DESC}){totalCount nodes{number title url state isDraft merged createdAt updatedAt closedAt body
  author{login} labels(first:10){nodes{name}} milestone{dueOn}}}}}`;

const res = await fetch("https://api.github.com/graphql", {
  method: "POST",
  headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "User-Agent": "war-room-sync" },
  body: JSON.stringify({ query, variables: { o: OWNER, r: REPO } }),
});
const json = await res.json();
if (!res.ok || json.errors) { console.error("GitHub query failed:", res.status, JSON.stringify(json.errors || json).slice(0, 300)); process.exit(1); }

const excerpt = (s) => String(s || "").replace(/\s+/g, " ").trim().slice(0, 280);
const r = json.data.repository;
const out = {
  generatedAt: new Date().toISOString(),
  repo: `${OWNER}/${REPO}`,
  discussions: r.discussions.nodes.map((d) => ({
    kind: "discussion", number: d.number, title: d.title, url: d.url, category: d.category && d.category.name,
    author: d.author && d.author.login, createdAt: d.createdAt, updatedAt: d.updatedAt, closed: d.closed,
    commentCount: d.comments.totalCount, commenters: d.comments.nodes.map((c) => ({ login: c.author && c.author.login, at: c.createdAt })),
    excerpt: excerpt(d.body),
  })),
  issues: r.issues.nodes.map((i) => ({
    kind: "issue", number: i.number, title: i.title, url: i.url, state: i.state.toLowerCase(), author: i.author && i.author.login,
    createdAt: i.createdAt, updatedAt: i.updatedAt, closedAt: i.closedAt, labels: i.labels.nodes.map((l) => l.name),
    dueOn: i.milestone && i.milestone.dueOn, commentCount: i.comments.totalCount, excerpt: excerpt(i.body), body: String(i.body || "").slice(0, 2000),
  })),
  pulls: r.pullRequests.nodes.map((p) => ({
    kind: "pull", number: p.number, title: p.title, url: p.url, state: p.merged ? "merged" : p.state.toLowerCase(), draft: p.isDraft,
    author: p.author && p.author.login, createdAt: p.createdAt, updatedAt: p.updatedAt, closedAt: p.closedAt,
    labels: p.labels.nodes.map((l) => l.name), dueOn: p.milestone && p.milestone.dueOn, excerpt: excerpt(p.body), body: String(p.body || "").slice(0, 2000),
  })),
  totals: { discussions: r.discussions.totalCount, issues: r.issues.totalCount, pulls: r.pullRequests.totalCount },
};
const outPath = process.env.ROOM_OUT || fileURLToPath(new URL("../room/data/room.json", import.meta.url));
writeFileSync(outPath, JSON.stringify(out, null, 1) + "\n");
console.log("room.json written:", out.discussions.length, "discussions,", out.issues.length, "issues,", out.pulls.length, "PRs");
// sync trigger 2026-11-30T05:28:05Z
