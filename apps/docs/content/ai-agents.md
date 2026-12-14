---
title: Build with an AI agent
description: Install BitoCard's agent skill so AI coding agents such as Claude Code, Cursor, Codex and GitHub Copilot write your BitoCard integration correctly.
---

# Build with an AI agent

If an AI coding agent writes part of your integration, install BitoCard's **agent skill** first. It gives the agent the same rules these docs give you: how keys and modes work, amounts in minor units, an `Idempotency-Key` on every POST, quote then order, processing not meaning failed, codes only on the single order, checking webhook signatures, and handling errors and retries. Agents that support [Agent Skills](https://agentskills.io) load it when they need it. These include Claude Code, Cursor, Codex, GitHub Copilot and Windsurf.

## Install

Run this in your project:

```bash
npx skills add bitocardshq/skill
```

Then ask your agent for what you want, for example *"sell MTN airtime through BitoCard from my Express app"* or *"verify BitoCard webhooks in my Laravel app"*.

## Keep your key out of the code

The skill never needs your API key, and neither does your agent. Put your `bc_test_…` key in an environment variable such as `BITOCARD_API_KEY` and let the code read it from there. Never paste a key into a prompt, and never let an agent write one into a file. Build and test in the [sandbox](/guides/sandbox-and-live) first.

## What the skill contains

- **The rules for a correct integration**, written for agents, with a small client in Node.js and Python.
- **These guides**, every endpoint an API key can call with the scope it needs, and every webhook event with an example.
- **The full reference for each area**: parameters, request fields, responses and examples.

Everything except the rules and the client examples is generated from these guides and the API document behind the [API reference](/reference). It is updated whenever the API changes, so it stays in step with these docs. Run `npx skills add bitocardshq/skill` again to get the latest version.

## Check the agent's work

An agent can still make mistakes. Before you go live, check that the code:

- sends a new `Idempotency-Key` on every POST, and the same one when it retries;
- quotes the price first, then orders with that `quote_id`;
- treats `processing` as not finished yet, never as failed;
- verifies the `BitoCard-Signature` header before it trusts a webhook;
- keeps delivered codes away from logs and analytics.

Then work through [Going live](/guides/sandbox-and-live#going-live).
