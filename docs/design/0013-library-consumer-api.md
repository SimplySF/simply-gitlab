# 0013 — Job tokens, non-replayable writes, and the reads a CI pipeline needs

**Status:** Implemented
**Package:** all three
**Date:** 2026-11-30

## Problem

`@simplysf/simply-plugins-core` talks to GitLab through its own `GitLabProvider`. That is about 550
lines of hand-rolled `fetch` with no timeout, no retry, no typed errors, and error handling that
matches on message text. Moving it onto `GitLabClient` would give it the transport this repo
already proves ([0001](0001-gitlab-client-core.md)). Today it cannot make the move, because it
would have to keep raw `fetch` for part of its calls, which is worse than either option on its own.
Here is what core lacks:

| Need                                                               | Before this doc                                                                         |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| Authenticate with a CI job token (`CI_JOB_TOKEN`)                  | `buildAuthHeaders` always sent `PRIVATE-TOKEN`, which GitLab rejects for a job token    |
| Compare two refs                                                   | No method                                                                               |
| Read a file's raw bytes                                            | Only the JSON/base64 endpoint, which costs a decode and ~33% more transfer              |
| Ask whether one branch exists                                      | Only `listBranches({ search })`, which is a substring match                             |
| Read one release by tag, create a release                          | Only `listReleases`                                                                     |
| Force a fresh `detailed_merge_status`                              | `getMergeRequest` could not pass `with_merge_status_recheck`                            |
| List a group's projects with `archived`, `empty_repo`, fork fields | `listGroupProjects` hard-coded `simple: true, archived: false`, which drops them        |
| A write that is not retried after it may have landed               | The transport retried every 5xx, POST included ([0009](0009-merge-request-comments.md)) |

Most of these are just as useful from a terminal or an agent. Comparing a release tag with `main`,
checking one branch, cutting a release, and rechecking a merge status right after a push are all
everyday pipeline steps.

## Decision

Extend core, and expose each new capability on both surfaces, following the core-first rule in
`AGENTS.md`. Every change is additive and keeps today's defaults. The one exception is
`commit create`, which stops retrying a write that may already have landed.

1. `GitLabConfig` gains `tokenKind?: 'personal' | 'job'`. It is set by `--gitlab-token-kind` or
   `SIMPLY_GITLAB_TOKEN_KIND`.
2. `JsonCall` gains `replayable?: boolean`, implemented as
   [0009](0009-merge-request-comments.md#retries) specifies. A failure after which the write may
   have landed is marked `maybeApplied` on the error. `createCommit` sends `replayable: false`.
3. New client methods: `getBranch`, `compare`, `getRawFile`, `getRelease`, and `createRelease`.
   `getMergeRequest` and `listGroupProjects` gain options.
4. New commands and tools: `branch view`, `commit compare`, `release view`, `release create`, and
   `mr view --recheck`.

## Behavior

### Job tokens

| `tokenKind`              | Header sent     |
| ------------------------ | --------------- |
| `'personal'` (or absent) | `PRIVATE-TOKEN` |
| `'job'`                  | `JOB-TOKEN`     |

| Setting    | Flag                  | Variable                   | Default    |
| ---------- | --------------------- | -------------------------- | ---------- |
| Token kind | `--gitlab-token-kind` | `SIMPLY_GITLAB_TOKEN_KIND` | `personal` |

- The variable is new, so it has no deprecated unprefixed name. A `--env-file` may set it: the
  worst a file can do is send a token under the wrong header, and GitLab answers that with a 401.
- An unknown kind is a `ConfigError`, not a fallback to `personal`. A typo in a pipeline would
  otherwise send the job token as `PRIVATE-TOKEN` and fail with a 401 that names nothing. The flag
  is an oclif option, so the CLI refuses a bad value before it parses anything else.
- The MCP server reads the variable through `resolveGitLabConfig`, the same way it reads the URL and
  the token.
- GitLab allows a job token on only some endpoints, and which ones depends on the instance version
  and on the project's job-token allowlist. Nothing here guesses which. A refused call is the usual
  `AuthError`.

### Non-replayable calls

`replayable` defaults to `true`. With `replayable: false`:

| Outcome                                   | Result                                         |
| ----------------------------------------- | ---------------------------------------------- |
| 429                                       | retried: GitLab rejected it before processing  |
| `ECONNREFUSED`                            | retried: the request was never sent            |
| 5xx                                       | `HttpError`, `maybeApplied: true`, no retry    |
| timeout, `ECONNRESET`, other socket error | `NetworkError`, `maybeApplied: true`, no retry |
| any 4xx                                   | unchanged; `maybeApplied` stays `false`        |

A marked error's message ends with `The change may have been applied anyway; check before
retrying.` The CLI's `--json` error object and the MCP error result add `"maybeApplied": true`, and
leave the field out otherwise. Checking whether the write landed is the caller's job, because only
the caller knows what to look for.

Which client methods use it:

| Method               | `replayable` | Why                                                         |
| -------------------- | ------------ | ----------------------------------------------------------- |
| `createCommit`       | `false`      | No natural key: a replay would make a second commit         |
| `createMergeRequest` | default      | A replay gets a 409 for the same source and target branches |
| `createRelease`      | default      | A replay gets a 409 for the same tag                        |
| `createBranch`       | default      | A replay is told the branch exists                          |
| PUT endpoints        | default      | Sending the same body again changes nothing                 |

### Client additions

| Method                                                                           | Endpoint                                                                      |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `getBranch(project, branch)`                                                     | `GET /projects/:id/repository/branches/:branch`                               |
| `compare(project, from, to, { straight? })`                                      | `GET /projects/:id/repository/compare`                                        |
| `getRawFile(project, filePath, { ref })`                                         | `GET /projects/:id/repository/files/:path/raw`, as text                       |
| `getRelease(project, tagName)`                                                   | `GET /projects/:id/releases/:tag_name`                                        |
| `createRelease(project, body)`                                                   | `POST /projects/:id/releases`                                                 |
| `getMergeRequest(project, iid, { recheckMergeStatus? })`                         | adds `with_merge_status_recheck=true`                                         |
| `listGroupProjects(group, limit, { simple?, includeArchived?, includeShared? })` | defaults unchanged: `simple: true`, active projects only, owned projects only |

- A missing branch or release is an `HttpError` with `status: 404`, like every other 404. It is not
  `undefined`, because a 404 can also mean the token cannot see the project, and turning that into
  "no" would hide it.
- `getRawFile` uses the transport's text mode, so a file that is not UTF-8 arrives mangled. Callers
  that need the exact bytes keep using `getFile` and `decodeFileContent`.
- `includeShared` (added after 0.12.0, for `sfdx-dependabot` in simply-plugins-core) lists the projects
  other groups have shared into the group as well. `with_shared` is always sent, because GitLab's own
  default is `true`. Baselines keep the `false` default: a project shared in belongs to another group,
  and its settings are that group's to hold.
- `buildReleaseCreateBody` builds the release body for both surfaces. It merges typed fields over
  a raw body and refuses a missing tag with a `ConfigError` that names `--tag`.

### Commands and tools

| Command                    | MCP tool                   | Kind  | Notes                                                                                                            |
| -------------------------- | -------------------------- | ----- | ---------------------------------------------------------------------------------------------------------------- |
| `gitlab branch view`       | `gitlab_branch_view`       | read  | `--branch`, exact name                                                                                           |
| `gitlab commit compare`    | `gitlab_commit_compare`    | read  | `--from`, `--to`, `--straight`; says when GitLab cut it short                                                    |
| `gitlab release view`      | `gitlab_release_view`      | read  | `--tag`                                                                                                          |
| `gitlab release create`    | `gitlab_release_create`    | write | `--tag`, `--name`, `--description`, `--ref`, `--milestone`, `--released-at`, `--body`/`--body-file`, `--dry-run` |
| `gitlab mr view --recheck` | `gitlab_mr_view` `recheck` | read  | new flag and input on an existing command and tool                                                               |

`getRawFile` and the `listGroupProjects` options have no surface of their own. `file view` already
returns a file's contents. The group listing serves baselines and library callers, and no command
lists a group's projects.

## Alternatives considered

**Keep the additions library-only.** That was the first draft of this doc. It was rejected because
core-first means a capability reaches both surfaces, and these reads are useful in a terminal too.

**Let callers pass arbitrary headers into `GitLabClient`.** This would cover job tokens and any
future header. It would also let a caller send `Authorization` alongside `PRIVATE-TOKEN`, and it
would move auth decisions out of the one place 0001 keeps them. An enum with two values can be
reviewed. A header map cannot.

**Make every POST non-replayable.** This is simpler, and it would throw away a retry that is safe
for every create that has a natural key.

**Return `undefined` from `getBranch` and `getRelease` on a 404.** This treats "cannot see" as
"does not exist".

**Add a generic `request()` escape hatch to the client.** It would close every gap at once, and it
is exactly what lets the next gap go unnoticed.

## Testing

- `config.test.ts`, `safety.test.ts`: the token kind resolves from the flag over the environment,
  is case-insensitive, refuses unknown values, and is read from an env file under its one name.
- `http.test.ts`: the retry table above, row by row, including a dropped socket, a timeout, and a
  refused connection.
- `gitlab-client.test.ts`: the path, query, and method of each new call; a `JOB-TOKEN` and no
  `PRIVATE-TOKEN`; `segment()` encoding of a branch with a `/`, a tag with a `+`, and a file path;
  the `listGroupProjects` defaults; `createCommit` sent once after a 502.
- `library-api.test.ts` (CLI) and `server.test.ts` (MCP): each new command and tool, the dry run, the
  missing-tag refusal, `--recheck`, and the job-token header end to end. `maybeApplied` is mapped on
  the MCP side and left out when unset.
