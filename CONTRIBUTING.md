# Contributing to TitanBot

Thank you for your interest in contributing to TitanBot! This guide covers local setup, project conventions, and what we look for in pull requests.

## Ways to Contribute

- Bug fixes and reliability improvements
- New commands or enhancements to existing features
- Documentation updates

Before starting large features, open an issue or discuss in the [support server](https://discord.gg/8kJBYhTGW9) so we can align on scope and avoid duplicate work.

## Getting Started

### Prerequisites

- **Node.js 24.21.0** (pinned in `.nvmrc`; Docker and CI use the same version)
- **PostgreSQL** (required; the bot does not start without it)
- A **Discord bot application** with the intents listed in [README.md](README.md#required-bot-intents)

### Local Setup

1. Fork and clone the repository.
2. Install dependencies:
   ```bash
   npm install
   ```
3. Copy the environment file and configure it:
   ```bash
   cp .env.example .env
   ```
   At minimum, set `DISCORD_TOKEN`, `CLIENT_ID`, and `GUILD_ID` for single-server development. See [README.md](README.md#manual-installation-steps) for full configuration options.
4. Verify your database setup (when using PostgreSQL):
   ```bash
   npm run migrate:check
   ```
5. Start the bot:
   ```bash
   npm start
   ```

For Docker-based setup, see [README.md](README.md#docker-deployment-recommended).

## Development Workflow

1. **Fork the repository** and create a branch from `main`.
2. **Make focused changes** — one logical change per pull request when possible.
3. **Open a pull request** with a clear description of what changed and why.

Use descriptive branch names, for example:

- `fix/ticket-panel-refresh`
- `feat/ticket-priority-filter`
- `docs/contributing-guide`

## Database & Migrations

TitanBot stores everything in PostgreSQL and exits if it cannot connect at startup. Storage helpers throw when a query fails: let the error reach the central handler so the user is told, and never report success before the write returns.

Useful commands:

| Command | Purpose |
| --- | --- |
| `npm run migrate` | Apply migrations |
| `npm run migrate:check` | Verify schema version matches expectations |
| `npm run migrate:status` | Show current migration status |

If your change modifies the database schema, update the expected schema version in `.env.example` (`SCHEMA_VERSION`, `SCHEMA_VERSION_LABEL`) and ensure `npm run migrate:check` passes locally.

Run `npm test` for unit tests and `npm run test:integration` for tests against a disposable PostgreSQL container (needs Docker). Both run in CI.

The economy, birthday and server counter modules are still in the tree but are not loaded. They are listed in `EXCLUDED_COMMAND_DIRS` in `src/handlers/loaders/commandLoader.js` and `EXCLUDED_BUTTON_DIRS` in `src/handlers/loaders/interactions.js`. The bot refuses to start with more than 78 commands.

## Code Guidelines

- **Match existing style** — ES modules (`import`/`export`), async/await, and the conventions used in neighboring files.
- **Handle errors gracefully** — catch failures, log with context, and send user-friendly embed replies where appropriate.
- **Avoid breaking guild isolation** — guild-specific config and data must stay scoped per server (`guild:{guildId}:...` keys, `interaction.guildId`).
- **Keep changes minimal** — prefer extending existing utilities and services over duplicating logic.
- **Document user-facing behavior** — update README.md when setup steps or configuration change; mention new env vars in `.env.example`.

There is no ESLint config in this repo today; consistency with surrounding code is the main bar.

## Pull Request Checklist

In your PR description, include:

- **What** changed
- **Why** the change is needed
- **How to test** it manually (commands, config, or env vars to set)

## Reporting Issues

When reporting a bug, include:

- Steps to reproduce
- Expected vs. actual behavior
- Relevant logs (`LOG_LEVEL=debug` can help locally)
- Bot version / commit hash if known

## License

By contributing, you agree that your contributions will be licensed under the same [MIT License](LICENSE) that covers this project.
