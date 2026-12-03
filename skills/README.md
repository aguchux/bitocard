# BitoCard agent skills

Skills that teach AI coding agents (Claude Code, Cursor, Codex, GitHub Copilot, Windsurf and others that read
[Agent Skills](https://agentskills.io)) to build against BitoCard's reseller API correctly.

| Skill | For |
| --- | --- |
| [`bitocard-api`](bitocard-api/SKILL.md) | Resellers' developers: catalogue, quotes, orders, wallet, webhooks, errors, sandbox and going live |

## Install

```bash
npx skills add bitocardshq/skill
```

Then ask your agent to build with BitoCard, for example "sell MTN airtime through BitoCard from my Express app". The
agent reads the skill when the task needs it. Keep your `bc_test_…` key in an environment variable: the skill never
needs it, and your agent should never write it into code.

## Maintaining

`bitocard-api/references/*` (except `client-examples.md`) is generated from the API's OpenAPI document and the docs
guides by `node scripts/agent-skill.mjs`: the guides, the list of endpoints, every event with an example, and
`references/api/<area>.md` with each operation in full (parameters, request fields, response examples); `apps/api/test/agent-skill.test.mjs` fails while it is out of date. Edit
`SKILL.md` and `client-examples.md` by hand, keeping them in step with `apps/docs/content`.
