import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const configPath = path.join(__dirname, 'config.json');
const outDir = path.join(__dirname, 'data');
const outFile = path.join(outDir, 'github.json');

const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
if (!token) {
  console.log('No GITHUB_TOKEN found; skipping live fetch (render.mjs will use existing data or Sample data).');
  process.exit(0);
}

const config = JSON.parse(await fs.readFile(configPath, 'utf8'));
const username = config.username;

const query = `
query($login: String!) {
  user(login: $login) {
    login
    name
    followers { totalCount }
    repositories(first: 100, ownerAffiliations: OWNER, isFork: false, orderBy: { field: UPDATED_AT, direction: DESC }) {
      totalCount
      nodes {
        name
        stargazerCount
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
          edges {
            size
            node {
              name
              color
            }
          }
        }
      }
    }
    contributionsCollection {
      totalCommitContributions
      restrictedContributionsCount
      totalPullRequestContributions
      totalIssueContributions
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            date
            contributionCount
            contributionLevel
          }
        }
      }
    }
  }
}
`;

const res = await fetch('https://api.github.com/graphql', {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'User-Agent': 'ritmo-profile-cards',
  },
  body: JSON.stringify({ query, variables: { login: username } }),
});

if (!res.ok) {
  console.error(`GitHub GraphQL error: ${res.status} ${res.statusText}`);
  process.exit(1);
}

const json = await res.json();
if (json.errors?.length) {
  console.error('GitHub GraphQL errors:', JSON.stringify(json.errors, null, 2));
  process.exit(1);
}

const user = json.data?.user;
if (!user) {
  console.error(`User "${username}" not found.`);
  process.exit(1);
}

const repos = user.repositories.nodes || [];
const stars = repos.reduce((sum, r) => sum + (r.stargazerCount || 0), 0);

const langMap = new Map();
for (const repo of repos) {
  for (const edge of repo.languages?.edges || []) {
    const name = edge.node.name;
    const prev = langMap.get(name) || { name, size: 0, color: edge.node.color || '#E1141A' };
    prev.size += edge.size || 0;
    langMap.set(name, prev);
  }
}

const languages = [...langMap.values()]
  .sort((a, b) => b.size - a.size)
  .slice(0, 8);

const cc = user.contributionsCollection;
const calendar = cc.contributionCalendar;
const days = calendar.weeks.flatMap((w) => w.contributionDays);

const data = {
  fetchedAt: new Date().toISOString(),
  isSample: false,
  login: user.login,
  followers: user.followers.totalCount,
  stats: {
    commits: (cc.totalCommitContributions || 0) + (cc.restrictedContributionsCount || 0),
    prs: cc.totalPullRequestContributions || 0,
    issues: cc.totalIssueContributions || 0,
    stars,
    repos: user.repositories.totalCount || 0,
  },
  languages,
  totalContributions: calendar.totalContributions || 0,
  days,
};

await fs.mkdir(outDir, { recursive: true });
await fs.writeFile(outFile, JSON.stringify(data, null, 2), 'utf8');
console.log(`Saved GitHub data for ${user.login} to profile/data/github.json`);
