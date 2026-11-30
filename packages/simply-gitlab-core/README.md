# @simplysf/simply-gitlab-core

Configuration, authentication, the HTTP client, and the shared logic that
[`@simplysf/simply-gitlab`](../simply-gitlab) (the CLI) and
[`@simplysf/simply-gitlab-mcp`](../simply-gitlab-mcp) (the MCP server) are both built on.

Everything a command does between parsing its input and rendering its result lives here, so the CLI
and the MCP server cannot disagree about what a rule means. Nothing in this package touches a
terminal or a process: no oclif, no child processes, no `process.argv`, nothing written to stdout or
stderr. `process.env` is read only through an injectable `env` parameter.

You want this package directly if you are building something else against GitLab in TypeScript. If
you want a CLI or an MCP server, install one of those instead.

```sh
npm install @simplysf/simply-gitlab-core
```

## Usage

```ts
import { GitLabClient, resolveGitLabConfig } from '@simplysf/simply-gitlab-core';

// Reads SIMPLY_GITLAB_URL (default https://gitlab.com) and SIMPLY_GITLAB_TOKEN, and throws a ConfigError
// naming what is missing.
const client = new GitLabClient(resolveGitLabConfig());

// A project is named by numeric id or by full path; the path is encoded for you.
const project = await client.getProject('group/subgroup/project');

// Lists follow pages up to your limit and tell you whether they got everything.
const { items, total, complete } = await client.listMergeRequests('group/project', { state: 'opened' }, 50);
if (!complete) console.warn(`showing ${items.length} of ${total ?? 'many'}`);
```

## What is in here

**Configuration and auth** — `resolveGitLabConfig`, `buildAuthHeaders`, `loadEnvFile`. A config's
`tokenKind: 'job'` sends a pipeline's `CI_JOB_TOKEN` as `JOB-TOKEN`; every other token goes as
`PRIVATE-TOKEN`.

**Transport** — `HttpTransport`, with retries on 429 and 5xx, a capped `Retry-After`, a 30s deadline
covering the response body, GitLab's bracketed array query parameters, a non-JSON mode for job
traces, and its offset-pagination headers. A call marked `replayable: false` is retried only when it
provably never reached GitLab. Any other failure is raised with `maybeApplied: true`, so a write
with no natural key, such as a commit, is never sent twice. `createCommit` uses it.

**The client** — `GitLabClient`, which owns project-path encoding and page walking, and returns
`{ items, total?, pages, complete }` from every list.

**Errors** — `ConfigError` (exit 2), `AuthError` (3), `NetworkError` (1), `HttpError` (1), all
extending `CliError`. `HttpError` carries the `status`, so "does this branch or release exist" is a
check on `status === 404`, never on the message text.

**Safety** — `assertWritesAllowed`/`isReadOnly` for `SIMPLY_GITLAB_READ_ONLY`; `redactSecrets` and
`sanitiseDeep` to keep a token out of any message or response body; `stripControl` and
`stripControlOneLine` for text the instance chose.

**Operations** — `assertIid`, `buildMergeRequestCreateBody`, `buildMergeRequestUpdateBody`,
`buildCommitBody`, `parseCommitActions`, `buildFileWrite`, `decodeFileContent`, `buildReleaseCreateBody`, `maskVariables`,
`tailLog`, `searchColumns`, and for creating a project — blank or from a template —
`buildProjectCreateBody`, `prepareProjectCreate`, `resolveNamespaceId`, `resolveGroupId`,
`resolveProjectId`. For users and groups, `checkGroupMembership` (whether a user belongs to a group,
decided the same way for every caller), `resolveUserId`, and `accessLevelName`.

**Rendering** — `formatTable`, `formatKeyValue`, and the column sets each list command uses.

**Testing** — `@simplysf/simply-gitlab-core/testing` exports `startTestServer` and `respondJson`, a
tiny local HTTP server that records every request. Both other packages test against it.

## Stability

Every export from `src/index.ts` is semver-covered: adding one is a minor or patch change, removing
or renaming one is breaking. `test/index.test.ts` pins the list, so a removal fails a test rather
than shipping quietly in a patch.

## Guides

User-facing documentation for the CLI and MCP server built on this package:
**https://simplysf.github.io/simply-cli/gitlab/**

## Documentation

- [GitLab client core design](../../docs/design/0001-gitlab-client-core.md)
- [Contributing](./CONTRIBUTING.md)

## License

Apache-2.0.
