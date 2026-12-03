# 0015 — Deleting a branch

**Status:** In progress
**Package:** all three
**Date:** 2026-12-03

## Problem

Nothing in core, the CLI, or the MCP server can delete a branch. The write-safety guide even says
so: "Nothing in this CLI deletes anything."

`simply-plugins-core` needs deletion for the happy-soup branch sync (its design 0072). The sync
merges production into each environment branch through a short-lived `branch-sync/<target>` branch.
GitLab removes that branch when the merge request merges with "delete source branch" set. But if a
person merges a stuck sync by hand and unticks that box, the merged branch stays, and the next sync
can't start until something deletes it. `simply-core`'s GitLab provider reaches GitLab only through
`GitLabClient`, whose `request` is private, so the client has to grow the call.

## Decision

Add `deleteBranch` to `GitLabClient`, and following this repository's rule that core capabilities
reach both surfaces, expose it as `gitlab branch delete` and the MCP tool `gitlab_branch_delete`.

It's the second destructive write after `mr merge` ([0011](0011-merge-request-merge.md)), so it
takes the same gate: `--confirm` on the CLI and `confirm: true` on the tool. A deleted branch can be
recreated only if you know where it pointed, so the command reads the branch first and reports its
tip commit in both the preview and the result.

## Behavior

### Core

- `GitLabClient.deleteBranch(project, branch)`: `DELETE /projects/:id/repository/branches/:branch`.
  It is thin, like `getBranch`. A missing branch is an `HttpError` with status 404, and a library
  caller that only wants the branch gone can treat that as done. It's `mutating`, and replayable,
  because a resend after a delete that landed answers 404 rather than doing harm.
- `prepareBranchDelete(client, project, branch)` reads the branch and refuses, before anything is
  sent, with a `ConfigError`:
  - the default branch: `main is the project's default branch. GitLab won't delete it; make another branch the default first.`
  - a protected branch: `release/1.2 is protected. Unprotect it first if it really should go.`

  It returns `{ branch, commit }`, where `commit` is the tip's full SHA.

- `executeBranchDelete(client, project, plan)` deletes it and returns
  `{ branch, commit, deleted: true }`.

### `gitlab branch delete`

| Flag        | Meaning                                                               |
| ----------- | --------------------------------------------------------------------- |
| `--project` | As for every command.                                                 |
| `--branch`  | Exact branch name. Required.                                          |
| `--confirm` | Send the delete. Without it, the command prints the plan and exits 1. |
| `--dry-run` | Print the plan and exit 0.                                            |

The branch is read in both modes, so a preview of a branch that doesn't exist fails with 404. Output:

```
Deleted   branch-sync/environment/uat
Commit    9ab31c07d1e0f4b6c2a8e5f7d3b1a9c0e2f4d6b8
Recreate  simply gitlab branch create --branch branch-sync/environment/uat --ref 9ab31c07d1e0f4b6c2a8e5f7d3b1a9c0e2f4d6b8
```

Under `--json`, it returns the result object (or the plan, with `deleted: false`, for a dry run).

### `gitlab_branch_delete`

Kind `destructive`, registered only with `--allow-writes`, with `destructiveHint`. It takes
`project`, `branch`, `dryRun`, and `confirm`. A call with neither `confirm: true` nor `dryRun` is
refused before anything is sent, as `gitlab_mr_merge` is.

## Alternatives considered

**A core method with no command or tool.** It's the smallest change, and `simply-plugins-core` only
needs the client call. Rejected: this repository's rule is that a capability in core reaches both
surfaces, and a library-only method is the kind of gap that rule exists to stop.

**No `--confirm`, as for `branch create`.** Creating a branch can be undone by deleting it, but
deleting one can only be undone by someone who knows the tip SHA. That's the line 0011 drew.

**Leave the protected-branch refusal to GitLab.** GitLab refuses too, but as a bare 403 or 405 that
doesn't say why. Reading the branch first costs one request, which the tip SHA needs anyway.

## Implementation plan

1. Core: `deleteBranch` on `GitLabClient`; `branches.ts` with `prepareBranchDelete` and
   `executeBranchDelete`; exports, with the export list in `index.test.ts` updated.
2. CLI: `src/commands/gitlab/branch/delete.ts`, the command snapshot, and the README.
3. MCP: the `gitlab_branch_delete` tool.
4. Guides: write-safety ("nothing deletes anything" no longer holds), scripting, and the MCP
   server guide's confirm note and tool table.

## Testing

- Client: DELETE on the encoded path, and a missing branch as a 404 `HttpError`.
- Core: the plan carries the tip SHA; the default and protected branches are refused before any
  DELETE is sent; execute sends exactly one DELETE.
- CLI: no `--confirm` sends nothing and exits 1; `--dry-run` sends nothing and exits 0; with
  `--confirm`, the output names the tip and how to recreate it.
- MCP: absent without `--allow-writes`; refused without `confirm` or `dryRun`; `tools.test.ts`
  pairs it with the command.
