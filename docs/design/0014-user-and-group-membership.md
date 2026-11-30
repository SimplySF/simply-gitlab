# 0014 — The authenticated user, and group membership

**Status:** Implemented
**Package:** all three
**Date:** 2026-11-30

## Problem

Nothing in core, the CLI, or the MCP server can answer two basic questions:

- **Who is this token?** The credentials guide says so outright: "There is no `whoami` command",
  and suggests listing projects as a stand-in. A wrong token then looks like an empty list.
- **Is a user a member of a group, and at what level?** `simply-plugins-core`'s planned
  `simply-project-init-core` ([its 0067]) checks that whoever creates a project belongs to the
  platform group before it creates anything. The team script it replaces did this by calling
  `GET /user` and `GET /groups/:id/members/all/:user_id` through a bare `HttpTransport`, which
  [0013](0013-library-consumer-api.md) argues against: every endpoint a caller depends on should be
  named, typed, and tested here.

## Decision

Add three client methods, one operation that decides membership the same way for every caller,
and two read commands with matching MCP tools.

| Core                                                             | CLI                         | MCP tool                    |
| ---------------------------------------------------------------- | --------------------------- | --------------------------- |
| `GitLabClient.getCurrentUser()`                                  | `gitlab user view`          | `gitlab_user_view`          |
| `GitLabClient.findUserByUsername()`                              | (used by `--user`)          | (used by `user`)            |
| `GitLabClient.getGroupMember()`                                  |                             |                             |
| `checkGroupMembership()`, `resolveUserId()`, `accessLevelName()` | `gitlab group member check` | `gitlab_group_member_check` |

## Behavior

### `gitlab user view`

`GET /user`. Prints the username, name, id, state, and profile URL. `--json` returns the payload.
It is the cheapest way to check a token: a bad one fails with exit code `3`. A CI job token cannot
call this endpoint, and GitLab's 401/403 says so.

### `gitlab group member check --group <path|id> [--user <username|id>]`

Answers whether `--user`, or the authenticated user when it is omitted, belongs to `--group`.

| Lookup                                                                                     | Result                                        |
| ------------------------------------------------------------------------------------------ | --------------------------------------------- |
| `GET /groups/:id/members/all/:user_id` → 200, `access_level > 0`, state `active` or absent | a member, with the access level               |
| → 200, but `access_level` 0 or another state (`awaiting`, …)                               | not a member, and why (the state is reported) |
| → 404                                                                                      | not a member                                  |
| anything else                                                                              | the error, unchanged                          |

- **`members/all` counts inherited membership.** Someone in a parent group is a member of every
  subgroup, and that is what "may this person act here" means. `--direct` uses `members/:user_id`
  instead, which counts only membership granted on the group itself.
- **Not being a member is an answer, not a failure.** The command exits `0` and prints
  `Member: no`. `--json` returns `{ group, user, member: false, … }`. A script that needs a member
  reads `.member`. An error exit means the question could not be answered (bad group, bad token).
- **`--user` takes a username or a numeric id.** A username is resolved with
  `GET /users?username=`. A username that matches no one is a `ConfigError` naming it, rather than
  a 404 that looks like "not a member".
- **The access level is named** (`Guest`, `Reporter`, `Developer`, `Maintainer`, `Owner`, and
  `Minimal access`/`Planner` where the instance has them), with the number kept in `--json`.

### Core

```ts
const membership = await checkGroupMembership(client, 'platform/salesforce');
// { group: 'platform/salesforce', user: { id, username }, member: true, accessLevel: 30,
//   accessLevelName: 'Developer', state: 'active', inherited: true }
```

`checkGroupMembership(client, group, { user?, direct? })` holds the rules above, so the CLI, the MCP
tool, and a library caller cannot disagree about what counts as a member. It never treats a 404 for
the group itself as "not a member": it reads the group first, so a misspelled group is an error.

## Alternatives considered

**`gitlab whoami`, at the top level.** Shorter, and familiar from other CLIs. It would also be the
only top-level command besides `search`, and `user view` leaves room for `user list` without a
rename.

**Exit non-zero when the user is not a member.** Convenient for `if` in a shell. It would also make
"not a member" indistinguishable, by exit code, from "the group does not exist", and every other
read command here exits `0` when it got an answer.

**A `--min-access-level` flag.** Useful, and easy to add later. Until a caller needs it, comparing
`.accessLevel` in `--json` output covers it.

## Implementation plan

1. `gitlab-client.ts`: `getCurrentUser`, `findUserByUsername`, `getGroupMember`.
2. `groups.ts`: `accessLevelName`, `resolveUserId`, `checkGroupMembership`; exported and pinned.
3. `commands/gitlab/user/view.ts` and `commands/gitlab/group/member/check.ts`, topics in
   `package.json`.
4. MCP tools, READMEs, the credentials guide's "Checking what you're connected as".

## Testing

- Core against the local test server: each row of the lookup table, inherited vs `--direct` paths,
  a username resolved and a username not found, a missing group as an error.
- CLI and MCP: `user view` output, `group member check` for a member and a non-member (exit `0`,
  `member: false`), the tool catalogue cross-check.
