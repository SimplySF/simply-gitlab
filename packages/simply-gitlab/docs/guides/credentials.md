---
title: Credentials
description: How the Simply GitLab CLI finds its connection settings, which token scope to use, and how flags, environment variables, and an env file take precedence.
---

Connection settings come from environment variables, from flags, or from a `.env` file named with
`-e/--env-file`. Only GitLab connection variables are read from that file; anything else in it is
ignored.

```
SIMPLY_GITLAB_TOKEN=glpat-...
SIMPLY_GITLAB_URL=https://gitlab.example.com   # omit entirely for gitlab.com
```

There are only two settings, and one of them has a default — `SIMPLY_GITLAB_URL` is `https://gitlab.com`
unless you say otherwise. A gitlab.com user needs the token and nothing else.

## Renamed variables

Every variable now starts with `SIMPLY_`. The unprefixed names — `GITLAB_URL`, `GITLAB_TOKEN`,
`GITLAB_SSL_VERIFY`, `GITLAB_READ_ONLY`, and `GITLAB_PROJECT` — are shared with other GitLab tools
such as `glab` and most GitLab MCP servers, so a shell set up for one of those quietly configured
this CLI as well.

The old names are deprecated, not yet removed. Each still works while its `SIMPLY_` name is unset,
and a command that relies on one prints a warning to stderr naming the rename. Once both are set the
`SIMPLY_` name wins and the old one is ignored without comment, so another tool can keep its own
`GITLAB_TOKEN`. The unprefixed names will stop working in a future major release; rename them, in
your shell and in any `.env` file, by adding the prefix.

## Tokens and scopes

The token is a personal access token (**Preferences › Access tokens**), a project access token, or
a group access token. All three work the same way; the CLI sends whichever you give it as GitLab's
`PRIVATE-TOKEN` header.

| Scope      | Covers                                      |
| ---------- | ------------------------------------------- |
| `read_api` | Every read command on this site. No writes. |
| `api`      | Reads and writes.                           |

Prefer `read_api` and reach for `api` only when you mean to change something — see
[Write safety](/guides/write-safety/) for why that distinction carries more weight than it looks
like it should.

OAuth 2 tokens are not supported: GitLab accepts those only as `Authorization: Bearer`, and this
CLI runs no OAuth flow.

## CI job tokens

Inside a pipeline, `CI_JOB_TOKEN` can stand in for an access token. GitLab accepts it only under its
own `JOB-TOKEN` header, so say which kind of token it is:

```sh
SIMPLY_GITLAB_TOKEN=$CI_JOB_TOKEN SIMPLY_GITLAB_TOKEN_KIND=job simply gitlab release view --tag "$CI_COMMIT_TAG"
```

`--gitlab-token-kind job` does the same from the command line. The kind is `personal` unless you set
it, and any value other than `personal` or `job` is an error rather than a silent fallback. This
variable is new, so it has no unprefixed name.

A job token can reach only some endpoints, and which ones depends on the GitLab version and on the
project's job token settings. A refused call is the usual authentication error, exit code `3`.

## Precedence

Explicit flags beat the environment, which beats the file's contents. That ordering is what makes
the two-file arrangement in [Write safety](/guides/write-safety/) work: a `read_api` file can be
the default, and a write-capable one is named explicitly for the one command that needs it.

```sh
simply gitlab mr list -e ~/gitlab.env --project group/project
simply gitlab mr update -e ~/gitlab-write.env --project group/project --mr 42 --state close
```

A variable exported as an empty string does not outrank the file. `export SIMPLY_GITLAB_TOKEN=` in a
wrapper script would otherwise discard the real token and fail as though nothing were configured.

## Naming a project

Not a credential, but it belongs in the same shell profile. `SIMPLY_GITLAB_PROJECT` sets the default for
`-p/--project`:

```sh
export SIMPLY_GITLAB_PROJECT=group/subgroup/project
simply gitlab mr list
```

A project is named by numeric id or full path, and the path is URL-encoded for you.

## Self-managed instances

Set `SIMPLY_GITLAB_URL` to the instance origin. A subpath is kept, because self-managed instances are
routinely served from one:

```
SIMPLY_GITLAB_URL=https://example.com/gitlab
```

One thing to watch: pasting a **project** URL from gitlab.com — `https://gitlab.com/group/project`
— sets the instance, not the project. The CLI keeps only the origin in that case, since gitlab.com
has no subpath. On a self-managed host it cannot tell a subpath from a project path, so give it the
instance root and name the project with `--project`.

## Certificate verification

Certificate verification is always on. For an instance behind an internal or agency certificate
authority, trust that CA rather than disabling verification:

```sh
NODE_EXTRA_CA_CERTS=/path/to/ca.pem simply gitlab project list
```

A `SIMPLY_GITLAB_SSL_VERIFY=false` carried over from other GitLab tooling is rejected with an error rather
than silently ignored, so nobody ends up believing verification is off when it is on, or the
reverse.

## Checking what you're connected as

`user view` shows the user the token belongs to:

```sh
simply gitlab user view
```

To check that you, or someone else, can act in a group, `group member check` reports membership and
the access level. Membership inherited from a parent group counts unless you pass `--direct`:

```sh
simply gitlab group member check --group platform/salesforce
simply gitlab group member check --group platform/salesforce --user grace --json | jq .member
```

Not being a member is an answer, not a failure: the command exits `0` with `Member: no`.

A wrong or expired token comes back as an authentication error with exit code `3`. A `403` on a
command that changes data says the token may be `read_api`-scoped, or that your role on the project
does not permit the change — so a refused write is distinguishable from a genuine permissions
problem.
