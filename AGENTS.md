# AGENTS.md

## Documentation map

Read [CONTRIBUTING.md](CONTRIBUTING.md) for setup, checks, and the pull-request checklist.
Read [docs/design/README.md](docs/design/README.md) before changing a user-visible command,
shared module, authentication, or API behavior; it defines when a design document is required and
indexes the topic records.

Use the smallest relevant topic document rather than loading the whole directory:

- [GitLab client core](docs/design/0001-gitlab-client-core.md): configuration, authentication,
  HTTP behavior, pagination conventions, and how a project reference is encoded.
- [Migration from `gitlab-mcp`](docs/design/0002-migration-from-gitlab-mcp.md): what this repo was
  before, what was ported, what was deliberately dropped, and every behavior that changed.
- [Repository content](docs/design/0003-repository-content.md): projects, branches, tags, releases,
  files, and commits — including binary-file handling and commit-action validation.
- [Merge requests](docs/design/0004-merge-requests.md): the `iid` versus `id` trap, draft titles,
  and why an empty update is refused.
- [CI/CD](docs/design/0005-cicd-and-variable-values.md): job traces, environments, and the CI
  variable value policy — the one place the CLI and the MCP server deliberately differ.
- [Search](docs/design/0006-search.md): why `--project` selects an endpoint rather than a filter,
  and the Advanced Search caveat.
- [Configuration baselines](docs/design/0007-configuration-baselines.md): the
  `gitlab config export/plan/apply` surface for holding many projects to one JSON baseline —
  the config shape, merge semantics, opt-in pruning, and why `apply` gets no MCP tool.
- [Creating a project](docs/design/0008-project-create.md): `gitlab project create`, the four
  template attributes and when `use_custom_template` is set, path-to-id resolution, and why a dry
  run still looks ids up.
- [Merge request comments](docs/design/0009-merge-request-comments.md) (`list` shipped, the rest
  Draft): `gitlab mr comment list/create/update`, reading code comments with `--code-only`, the
  quick-action guard, why a comment create is not retried on an ambiguous failure, and why delete
  was left to its own design.
- [MCP install](docs/design/0010-mcp-install.md): `gitlab mcp install`, which writes the server into
  MCP clients. The client logic is `simply-gitlab-mcp/src/mcpClients`, kept identical to
  simply-atlassian's copy: change both together.
- [Merging a merge request](docs/design/0011-merge-request-merge.md): `gitlab mr merge`,
  `--auto-merge` onto a merge train, the experimental `--skip-merge-train`, why `--confirm` returns,
  and how a bare 405 is explained.
- [Environment variable names](docs/design/0012-simply-env-prefix.md): the `SIMPLY_` prefix, the
  deprecated unprefixed names, how the two resolve and warn, the `--project` rebinding, and loading
  from `--env-file`. Mirrors simply-atlassian's 0023: change both together.
- [Job tokens and non-replayable writes](docs/design/0013-library-consumer-api.md): `JOB-TOKEN`
  auth, the transport's `replayable: false` and `maybeApplied`, why `commit create` is not retried,
  and `branch view`, `commit compare`, `release view/create`, and `mr view --recheck`.
- [Users and group membership](docs/design/0014-user-and-group-membership.md): `user view`,
  `group member check`, what counts as a member (active, inherited unless `--direct`), and why
  "not a member" exits 0.
- [Deleting a branch](docs/design/0015-branch-delete.md): `deleteBranch` on the client, and
  `gitlab branch delete` / `gitlab_branch_delete`, the second destructive write: why it takes
  `--confirm`, why it reads the tip first, and why the default and protected branches are refused.

The package [README](packages/simply-gitlab/README.md) is the generated user-facing command
reference. Update command metadata first, then regenerate it as described in `CONTRIBUTING.md`.

The published documentation is built by [simply-cli](https://github.com/SimplySF/simply-cli) from
the **published packages**, not from this repo. The guides live in `packages/*/docs/guides/` and are
listed in each package's `files`, so they travel with a release; the command reference is generated
from `oclif.manifest.json`. A guide change therefore reaches the site when the package is released,
not when it merges — which is deliberate, so the site describes what people have installed. Never
hand-write a reference page. A guide that no longer matches `--help` is worse than no guide.

## Working conventions

- **Implement functionality in `@simplysf/simply-gitlab-core` first, then expose it through both
  `simply-gitlab` (the CLI) and `simply-gitlab-mcp`.** The core package holds the behavior; the
  other two are thin surfaces over it. Putting logic in a command means the MCP server cannot reach
  it without a second implementation, and two implementations of the same rule drift.

  Both surfaces are closed allowlists, so exposing is a real step rather than something that happens
  for free: a CLI command declares its `flags`, and an MCP tool declares its `inputSchema`. A
  capability that lives in core and reaches only one of them is the failure worth checking for.
  There is exactly one deliberate exception, `--reveal` on `gitlab ci variable list`, and
  [0005](docs/design/0005-cicd-and-variable-values.md) explains why; a test pins it, so a second
  exception cannot appear by accident.

  Anything touching a terminal, a process, `process.argv`, stdout or stderr stays out of core.

- **GitLab's API is snake_case, and request and response objects are written the way the wire writes
  them.** The `camelcase` lint rule is configured with `properties: 'never'` for this. Our own
  identifiers and every function parameter stay camelCase; only object properties that mirror a
  GitLab field are exempt. Renaming its fields on the way in and back out again would mean two
  spellings for every attribute and a translation layer to keep in step.

- **A project is addressed by id or full path, and the path must be URL-encoded.** Use the client's
  methods rather than building a path by hand; `segment()` is what makes `group/project` reach the
  right route instead of a 404 with no explanation.

- **Anything the instance chose is untrusted text.** Merge request titles, commit messages, file
  contents, and job traces are all controlled by whoever can push or open a merge request. Print them
  through `logSafe`, never `this.log`. Error messages that interpolate a response body use
  `stripControlOneLine`, so a newline in a body cannot forge an extra stderr line.

- A new command, user-visible flag/output/error change, or new shared module needs a design document
  in `docs/design/` **before** implementation, following the process in
  [docs/design/README.md](docs/design/README.md). After landing, correct the doc to match what
  shipped and update its `Status` line and index row.

- Before calling a command or flag change finished, work through the "Pull Requests" checklist in
  `CONTRIBUTING.md`. Nothing local enforces two of its steps, so they are the ones most often
  skipped: run `pnpm run readme` in `packages/simply-gitlab` and commit the regenerated README, and
  run `pnpm run build` so `command-snapshot.json` regenerates and commit it. CI catches a stale
  snapshot but not a stale README.

- Every CLI command needs a matching MCP tool whose `command` names it.
  `packages/simply-gitlab-mcp/test/tools.test.ts` cross-checks the catalogue against
  `command-snapshot.json` in both directions, so adding a command without a tool fails CI.

- Command copy (summaries, descriptions, examples) lives inline as static class properties on the
  command classes. There is no `messages/*.md` convention here; SimplySF's Salesforce CLI repos use
  one via `@salesforce/core`, which does not apply to this project.
