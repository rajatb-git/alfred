# Trading skills from tradermonty/claude-trading-skills

## Why

The owner wants Alfred to analyse the stock market with tested, public skills instead of rules written for Alfred. They chose [tradermonty/claude-trading-skills](https://github.com/tradermonty/claude-trading-skills): MIT licence, about 11k stars, about 87 skills with their own tests. The skills research and plan. None of them places orders, and placing orders stays with the Robinhood connection (on hold).

## Approaches

1. **Load the skills and run their scripts (chosen).** Alfred loads each skill's SKILL.md and can run the Python scripts the instructions name. The skills then work the way they were written and tested. This needs Python 3.11 to 3.13 on the LXC.
2. **Instructions only.** Alfred loads the SKILL.md files but runs nothing. Most skills compute their scores in scripts, so this would leave a partial copy that the model fills in by guessing.
3. **A general shell tool**, such as Mastra's workspace sandbox with `execute_command`. With no approvals, a small model could run any command on the LXC. Rejected.

## Design

**Getting the pack.**

- A new script, `deploy/trading-skills.sh`, is run by the owner when they want the skills.
- It checks for `python3` 3.11 to 3.13 with `venv` and `git`. If one is missing it says so and stops. It installs no system packages, as with `install.sh`.
- It clones the pack at a pinned commit into `<DATA_DIR>/skills/claude-trading-skills`. It then makes a virtual environment there and installs the pack's own Python dependencies (`jsonschema`, `packaging`, `pyyaml`, `requests`, `scipy`, `yfinance`).
- Running it again updates to the commit pinned in the script.
- `docs/setup.md` gets a short section.

**Loading.**

- The server finds `<DATA_DIR>/skills/claude-trading-skills/skills/*/SKILL.md` and hands the folders of the switched-on skills to the agent's `skills` option.
- Mastra adds its `skill`, `skill_search` and `skill_read` tools.
- With no pack installed, nothing changes.

**Running scripts.**

- One tool, `run_skill_script({ script, args })`.
- `script` is a path as the skills write it, such as `skills/position-sizer/scripts/position_sizer.py`. It must be a `.py` file inside the `scripts` folder of a switched-on skill.
- It runs with the pack's virtual environment's Python, with no shell, and arguments are passed as a list.
- The working folder is `<DATA_DIR>/skills-work`, so reports and the trade journal land there, not in the pack.
- The environment holds only `PATH`, `HOME` (the work folder) and `FMP_API_KEY` when one is saved.
- A run times out after 5 minutes, and the output it returns is cut to 20,000 characters.
- No approval: the scripts read data and compute.

**Settings, Skills** (a new section).

- It says whether the pack is installed and whether its Python is ready, and gives the command to run if not.
- It lists the skills by name and description, each with a switch, and has a field for a Financial Modeling Prep key, stored sealed like other secrets.
- By default, skills that need no key are on. Skills that `skills-index.yaml` marks as needing a key are off until one is saved.

**In the chat.**

- A script run shows a card with the skill, the arguments and the output, folded.
- Loading a skill shows one line: "Used the Position Sizer skill".

## Left to the builder

- The card's look follows the existing tool cards.
- How the server reads `skills-index.yaml`; it is YAML, and the `yaml` package is already a dependency, or is added.
- Tests use a tiny pretend pack (one skill, one script) under `apps/server/src/testing/`. Fake mode uses it too.

## Not doing

- Placing orders.
- Other skill packs.
- A general shell.
- Installing Python.
