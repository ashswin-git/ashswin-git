// Reads public GitHub data for the profile cards and saves it to profile/data/github.json.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(await fs.readFile(path.join(DIR, "config.json"), "utf8"));
const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.log("No GITHUB_TOKEN set, skipping fetch. Cards will use sample data.");
  process.exit(0);
}

async function gql(query, variables = {}) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: "bearer " + token, "Content-Type": "application/json", "User-Agent": "profile-cards" },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error("GraphQL error: " + JSON.stringify(json.errors || json).slice(0, 500));
  return json.data;
}

const login = config.username;
const base = await gql(
  "query($login:String!){ user(login:$login){ name createdAt followers{totalCount} following{totalCount}" +
    " pullRequests{totalCount} issues{totalCount}" +
    " contributionsCollection{ contributionCalendar{ totalContributions weeks{ contributionDays{ date contributionCount contributionLevel weekday } } } } } }",
  { login }
);
const user = base.user;

// Public, non-fork repos owned by the user (paged).
const repos = [];
let cursor = null;
do {
  const d = await gql(
    "query($login:String!,$cursor:String){ user(login:$login){ repositories(first:100, after:$cursor, ownerAffiliations:OWNER, privacy:PUBLIC, isFork:false){ totalCount pageInfo{hasNextPage endCursor} nodes{ name stargazerCount languages(first:20){ edges{ size node{ name color } } } } } } }",
    { login, cursor }
  );
  const r = d.user.repositories;
  repos.push(...r.nodes);
  cursor = r.pageInfo.hasNextPage ? r.pageInfo.endCursor : null;
} while (cursor);

// All-time commit contributions, one year window at a time.
let commits = 0;
const start = new Date(user.createdAt);
const now = new Date();
for (let from = new Date(start); from < now; ) {
  const to = new Date(Math.min(new Date(from).setFullYear(from.getFullYear() + 1), now.getTime()));
  const d = await gql(
    "query($login:String!,$from:DateTime!,$to:DateTime!){ user(login:$login){ contributionsCollection(from:$from,to:$to){ totalCommitContributions } } }",
    { login, from: from.toISOString(), to: to.toISOString() }
  );
  commits += d.user.contributionsCollection.totalCommitContributions;
  from = to;
}

const languages = {};
for (const r of repos) for (const e of r.languages.edges) {
  const k = e.node.name;
  languages[k] = languages[k] || { size: 0, color: e.node.color };
  languages[k].size += e.size;
}

const levelMap = { NONE: 0, FIRST_QUARTILE: 1, SECOND_QUARTILE: 2, THIRD_QUARTILE: 3, FOURTH_QUARTILE: 4 };
const cal = user.contributionsCollection.contributionCalendar;
const data = {
  fetchedAt: now.toISOString(),
  login,
  stats: {
    commits,
    prs: user.pullRequests.totalCount,
    issues: user.issues.totalCount,
    stars: repos.reduce((s, r) => s + r.stargazerCount, 0),
    repos: repos.length,
    followers: user.followers.totalCount,
  },
  languages,
  calendar: {
    total: cal.totalContributions,
    weeks: cal.weeks.map((w) => w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount, level: levelMap[d.contributionLevel] ?? 0, weekday: d.weekday }))),
  },
};
await fs.mkdir(path.join(DIR, "data"), { recursive: true });
await fs.writeFile(path.join(DIR, "data", "github.json"), JSON.stringify(data, null, 2));
console.log("Saved profile/data/github.json", JSON.stringify(data.stats));
