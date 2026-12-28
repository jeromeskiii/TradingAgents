# Contributing

Thank you for helping with TradingAgents. Issues and pull requests are welcome.

## Reporting an issue

Give the output of `tradingagents --version`, the model you use, what you did, what you expected and what
happened. Remove keys and anything private first.

## Opening a pull request

- Keep one change to a pull request, and say what it does and why.
- Open an issue first for a large change or a new dependency.
- Make sure `npm run typecheck`, `npm run lint` and `npm run build` pass (Node.js 22 or later, after `npm ci`).
- Do not commit credentials or machine-specific paths and hosts.

## Syncing with upstream

This repository is a fork of [TauricResearch/TradingAgents](https://github.com/TauricResearch/TradingAgents).
`origin` is the fork; `upstream` is TauricResearch's repository. To pull upstream changes:

```bash
git fetch upstream
git switch -c chore/sync-upstream-<version>
git merge upstream/main --no-edit
npm run ci:install && npm run typecheck && npm run lint && npm run compile
bun blood-compute/parity.ts   # after rebuilding blood-compute/bin/ta-compute
```

Resolve conflicts, open a pull request and merge it. Never rebase `main` and never push `main` directly.
When upstream changes `src/compute/*`, port the same change to `blood-compute/src/*.blood`, rebuild the
native binary (`cd blood-compute && blood build -o bin/ta-compute`), and add a parity case so the two engines stay equal.

## Security

Report a security problem privately, as [SECURITY.md](SECURITY.md) says, not in an issue.

## License

Contributions are made under the [Apache License 2.0](LICENSE), the license of the project.
