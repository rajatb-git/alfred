# Trading skills from tradermonty/claude-trading-skills

## Why

The owner wants Alfred to analyse the stock market with tested, public skills instead of rules written for Alfred. They chose [tradermonty/claude-trading-skills](https://github.com/tradermonty/claude-trading-skills) (MIT, about 11k stars, about 87 skills). The skills research and plan; none places orders.

## Approaches

1. **Markdown only (chosen by the owner).** The skills are their markdown files and nothing else. Alfred gets its data from the Portfolio Dashboard and web search.
2. **Markdown plus the skills' Python scripts.** This needs Python on the LXC and lets Alfred run third-party code. The owner turned it down.
3. **A general shell tool.** Rejected, because a small model with no approvals could run anything.

## Design

- The skills that run no scripts and need no helper agents are copied unchanged into `apps/server/skills/`, with the pack's licence and a note of the commit they came from: `us-stock-analysis`, `market-news-analyst` and `us-market-bubble-detector`. Each is its SKILL.md and its `references/*.md`. `scenario-analyzer` also runs no scripts, but it needs helper agents and saves files, so it is left out.
- `createAlfredAgent` passes their folders to Mastra's `skills` option. Mastra lists them for the model and adds its `skill`, `skill_search` and `skill_read` tools.
- One line in Alfred's instructions maps the skills' tool names (WebSearch, WebFetch) to Alfred's own (`web_search`, `read_page`). It points to the Portfolio Dashboard tools for holdings, prices and gains, and says scripts can't be run and reports go in the reply.
- Biome skips `apps/server/skills`, so the files stay as the pack has them.

## Not doing

- Scripts.
- Python.
- A Settings page for skills.
- Placing orders.
