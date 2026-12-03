/*
 * Copyright (c) 2026, SimplySF.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { buildAuthHeaders } from './auth.js';
import type { GitLabConfig } from './config.js';
import { ConfigError } from './errors.js';
import { HttpTransport, type JsonCall, type QueryValue } from './http.js';
import { keepComment } from './merge-request-comments.js';

/** Everything a caller needs after following pages: the items plus why paging stopped. */
export interface ListResult<T = unknown> {
  readonly items: readonly T[];
  /** The instance's reported match count, when it reports one. */
  readonly total?: number;
  readonly pages: number;
  /** False when the caller's limit cut the results short. */
  readonly complete: boolean;
}

/** GitLab's own ceiling on `per_page`; asking for more is silently clamped to it. */
const MAX_PER_PAGE = 100;

/** How many pages one list call will follow before giving up, however small the page size. */
const MAX_PAGES = 100;

const API_BASE = '/api/v4';

export type ProjectRef = string | number;

export interface ListProjectsOptions {
  readonly membership?: boolean;
  readonly owned?: boolean;
  readonly simple?: boolean;
  readonly search?: string;
  readonly orderBy?: string;
  readonly sort?: 'asc' | 'desc';
}

export interface ListBranchesOptions {
  readonly search?: string;
}

export interface ListTagsOptions {
  readonly search?: string;
  readonly orderBy?: string;
  readonly sort?: 'asc' | 'desc';
}

export interface ListCommitsOptions {
  readonly ref?: string;
  readonly since?: string;
  readonly until?: string;
  readonly path?: string;
  readonly author?: string;
  readonly withStats?: boolean;
}

export type MergeRequestState = 'opened' | 'closed' | 'locked' | 'merged' | 'all';

export interface ListMergeRequestsOptions {
  readonly state?: MergeRequestState;
  readonly sourceBranch?: string;
  readonly targetBranch?: string;
  readonly search?: string;
  readonly authorUsername?: string;
  readonly reviewerUsername?: string;
  readonly labels?: readonly string[];
  readonly orderBy?: string;
  readonly sort?: 'asc' | 'desc';
}

export interface ListMergeRequestNotesOptions {
  /** By creation time. GitLab's default is `desc`, so a limit returns the latest comments. */
  readonly sort?: 'asc' | 'desc';
  /** Also return the notes GitLab writes itself ("added 3 commits"). Ignored with `codeOnly`. */
  readonly includeSystem?: boolean;
  /** Only comments on the diff: a line, a range of lines, or a whole file. */
  readonly codeOnly?: boolean;
}

export type JobScope =
  'created' | 'pending' | 'running' | 'failed' | 'success' | 'canceled' | 'skipped' | 'waiting_for_resource' | 'manual';

export interface ListJobsOptions {
  readonly scope?: readonly JobScope[];
}

export interface ListEnvironmentsOptions {
  readonly name?: string;
  readonly search?: string;
  readonly states?: 'available' | 'stopped';
}

export type SearchScope =
  | 'projects'
  | 'issues'
  | 'merge_requests'
  | 'milestones'
  | 'wiki_blobs'
  | 'commits'
  | 'blobs'
  | 'notes'
  | 'users'
  | 'snippet_titles';

export interface SearchOptions {
  readonly scope: SearchScope;
  readonly search: string;
  /** Narrow to one project. Mutually exclusive with `group`. */
  readonly project?: ProjectRef;
  /** Narrow to one group. Mutually exclusive with `project`. */
  readonly group?: ProjectRef;
  /** Only meaningful for the `blobs` scope: a `filename:`/`path:`-style filter GitLab understands. */
  readonly ref?: string;
}

export interface FileOptions {
  readonly ref: string;
}

export interface CompareOptions {
  /**
   * Compare `from..to` directly instead of from their merge base (`from...to`), which is GitLab's
   * default. The default is what "what would merging `to` bring in" needs.
   */
  readonly straight?: boolean;
}

export interface GetGroupMemberOptions {
  /** Count only membership granted on the group itself, not membership inherited from a parent. */
  readonly direct?: boolean;
}

export interface GetMergeRequestOptions {
  /**
   * Ask GitLab to work `detailed_merge_status` out again rather than return what it cached. Right
   * after a push the cached value can be stale for several seconds.
   */
  readonly recheckMergeStatus?: boolean;
}

export interface ListGroupProjectsOptions {
  /**
   * GitLab's reduced project view. Defaults to `true`. The reduced view leaves out `archived`,
   * `empty_repo`, and the fork fields, so a caller that needs those passes `false`.
   */
  readonly simple?: boolean;
  /** Include archived projects as well. Defaults to `false`, which lists only active ones. */
  readonly includeArchived?: boolean;
  /**
   * Include projects that other groups have shared into this one. Defaults to `false`, which lists
   * only the projects the group and its subgroups own. Baselines rely on that default: a project
   * shared in belongs to another group, and its settings are that group's to hold.
   */
  readonly includeShared?: boolean;
}

export interface WriteFileInput {
  readonly branch: string;
  readonly content: string;
  readonly commitMessage: string;
  readonly encoding?: 'text' | 'base64';
  readonly authorEmail?: string;
  readonly authorName?: string;
  readonly startBranch?: string;
  /** Update only: the last known commit id for the file, so a concurrent edit is rejected. */
  readonly lastCommitId?: string;
}

export interface CommitAction {
  readonly action: 'create' | 'delete' | 'move' | 'update' | 'chmod';
  readonly file_path: string;
  readonly previous_path?: string;
  readonly content?: string;
  readonly encoding?: 'text' | 'base64';
  readonly last_commit_id?: string;
  readonly execute_filemode?: boolean;
}

/**
 * A path segment built from user input. GitLab addresses a project either by numeric id or by its
 * URL-encoded full path, so `group/project` has to arrive as `group%2Fproject` — an un-encoded
 * slash reads as a different route entirely and answers 404 with nothing pointing at the cause.
 */
function segment(value: ProjectRef): string {
  const text = String(value).trim();
  if (text === '') throw new ConfigError('A project id or path is required, but an empty value was given.');
  return encodeURIComponent(text);
}

/** Drops the entries a caller left unset so they never reach the query string as "undefined". */
function query(pairs: Record<string, QueryValue>): Record<string, QueryValue> {
  return Object.fromEntries(Object.entries(pairs).filter(([, value]) => value !== undefined));
}

/**
 * GitLab REST client. Owns the two things callers should never have to think about: addressing a
 * project by path rather than id, and following offset pagination to a caller's limit while
 * reporting honestly whether anything was left behind.
 */
export class GitLabClient {
  /** The instance this client talks to, for callers that need to render a URL beside a result. */
  public readonly url: string;
  private readonly transport: HttpTransport;

  public constructor(config: GitLabConfig) {
    this.url = config.url;
    this.transport = new HttpTransport({
      baseUrl: config.url,
      headers: buildAuthHeaders(config),
    });
  }

  // --- Projects ---

  public listProjects(options: ListProjectsOptions = {}, limit = 20): Promise<ListResult> {
    return this.collect(
      '/projects',
      query({
        membership: options.membership,
        owned: options.owned,
        simple: options.simple,
        search: options.search,
        order_by: options.orderBy,
        sort: options.sort,
      }),
      limit,
    );
  }

  public async getProject(project: ProjectRef): Promise<unknown> {
    return this.request(`/projects/${segment(project)}`, { method: 'GET' });
  }

  /**
   * Creates a project. The body is built by `buildProjectCreateBody`; when it names a template,
   * GitLab answers as soon as the project record exists and applies the template asynchronously,
   * reporting progress in the payload's `import_status`.
   */
  public async createProject(body: Record<string, unknown>): Promise<unknown> {
    return this.request('/projects', { method: 'POST', body, mutating: true });
  }

  // --- Namespaces ---

  /** A group or a user namespace, by id or URL-encoded full path — the same route serves both. */
  public async getNamespace(namespace: ProjectRef): Promise<unknown> {
    return this.request(`/namespaces/${segment(namespace)}`, { method: 'GET' });
  }

  // --- Users and group members ---

  /** The user the configured token belongs to. A CI job token cannot call this endpoint. */
  public async getCurrentUser(): Promise<unknown> {
    return this.request('/user', { method: 'GET' });
  }

  /**
   * The user with exactly this username, or `undefined`. GitLab's `username` filter is an exact,
   * case-insensitive match, so at most one user comes back.
   */
  public async findUserByUsername(username: string): Promise<unknown> {
    const name = username.trim();
    if (name === '') throw new ConfigError('A username is required, but an empty value was given.');
    const users = await this.request<unknown[]>('/users', { method: 'GET', query: { username: name } });
    return Array.isArray(users) ? users[0] : undefined;
  }

  /**
   * One user's membership of a group. By default it includes membership inherited from parent
   * groups (`members/all`), which is what "may this user act here" asks. `direct` reads only the
   * membership granted on the group itself. A user who is not a member is a 404 `HttpError`.
   */
  public async getGroupMember(
    group: ProjectRef,
    userId: number,
    options: GetGroupMemberOptions = {},
  ): Promise<unknown> {
    const route = options.direct === true ? 'members' : 'members/all';
    return this.request(`/groups/${segment(group)}/${route}/${userId}`, { method: 'GET' });
  }

  // --- Repository files ---

  public async getFile(project: ProjectRef, filePath: string, options: FileOptions): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/repository/files/${segment(filePath)}`, {
      method: 'GET',
      query: { ref: options.ref },
    });
  }

  public async createFile(project: ProjectRef, filePath: string, input: WriteFileInput): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/repository/files/${segment(filePath)}`, {
      method: 'POST',
      body: fileBody(input),
      mutating: true,
    });
  }

  public async updateFile(project: ProjectRef, filePath: string, input: WriteFileInput): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/repository/files/${segment(filePath)}`, {
      method: 'PUT',
      body: fileBody(input),
      mutating: true,
    });
  }

  /**
   * A file's contents exactly as stored, as text. Cheaper than `getFile`, which wraps the same bytes
   * in base64 inside JSON. A file that is not UTF-8 arrives mangled; read those with `getFile` and
   * `decodeFileContent`.
   */
  public async getRawFile(project: ProjectRef, filePath: string, options: FileOptions): Promise<string> {
    return this.transport.text({
      method: 'GET',
      path: `${API_BASE}/projects/${segment(project)}/repository/files/${segment(filePath)}/raw`,
      query: { ref: options.ref },
    });
  }

  // --- Branches ---

  public async listBranches(project: ProjectRef, options: ListBranchesOptions = {}, limit = 20): Promise<ListResult> {
    return this.collect(`/projects/${segment(project)}/repository/branches`, query({ search: options.search }), limit);
  }

  /**
   * One branch by exact name. A missing branch is an `HttpError` with status 404, as is a project
   * the token cannot see: the two look the same from here, so this does not turn either into "no".
   */
  public async getBranch(project: ProjectRef, branch: string): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/repository/branches/${segment(branch)}`, { method: 'GET' });
  }

  public async createBranch(project: ProjectRef, branch: string, ref: string): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/repository/branches`, {
      method: 'POST',
      body: { branch, ref },
      mutating: true,
    });
  }

  /**
   * Deletes one branch by exact name. A missing branch is an `HttpError` with status 404, as with
   * `getBranch`; a caller that only wants the branch gone can treat that as done. GitLab refuses to
   * delete the default branch or a protected one, also as an `HttpError`.
   */
  public async deleteBranch(project: ProjectRef, branch: string): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/repository/branches/${segment(branch)}`, {
      method: 'DELETE',
      mutating: true,
    });
  }

  // --- Commits ---

  public async listCommits(project: ProjectRef, options: ListCommitsOptions = {}, limit = 20): Promise<ListResult> {
    return this.collect(
      `/projects/${segment(project)}/repository/commits`,
      query({
        ref_name: options.ref,
        since: options.since,
        until: options.until,
        path: options.path,
        author: options.author,
        with_stats: options.withStats,
      }),
      limit,
    );
  }

  public async getCommit(project: ProjectRef, sha: string): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/repository/commits/${segment(sha)}`, { method: 'GET' });
  }

  public async getCommitDiff(project: ProjectRef, sha: string): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/repository/commits/${segment(sha)}/diff`, { method: 'GET' });
  }

  /**
   * The commits and diffs between two refs. GitLab caps how many it returns and says so in the
   * payload (`compare_timeout`, a truncated `diffs` list) rather than failing.
   */
  public async compare(project: ProjectRef, from: string, to: string, options: CompareOptions = {}): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/repository/compare`, {
      method: 'GET',
      query: query({ from, to, straight: options.straight }),
    });
  }

  /**
   * Not replayable: a commit has no natural key, so a retry after a 502 that GitLab had already
   * acted on would make a second commit. Such a failure is raised with `maybeApplied` instead.
   */
  public async createCommit(project: ProjectRef, body: Record<string, unknown>): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/repository/commits`, {
      method: 'POST',
      body,
      mutating: true,
      replayable: false,
    });
  }

  // --- Merge requests ---

  public async listMergeRequests(
    project: ProjectRef,
    options: ListMergeRequestsOptions = {},
    limit = 20,
  ): Promise<ListResult> {
    return this.collect(
      `/projects/${segment(project)}/merge_requests`,
      query({
        state: options.state,
        source_branch: options.sourceBranch,
        target_branch: options.targetBranch,
        search: options.search,
        author_username: options.authorUsername,
        reviewer_username: options.reviewerUsername,
        labels: options.labels === undefined ? undefined : options.labels.join(','),
        order_by: options.orderBy,
        sort: options.sort,
      }),
      limit,
    );
  }

  public async getMergeRequest(
    project: ProjectRef,
    iid: number,
    options: GetMergeRequestOptions = {},
  ): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/merge_requests/${iid}`, {
      method: 'GET',
      query: options.recheckMergeStatus === true ? { with_merge_status_recheck: true } : undefined,
    });
  }

  public async createMergeRequest(project: ProjectRef, body: Record<string, unknown>): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/merge_requests`, { method: 'POST', body, mutating: true });
  }

  public async updateMergeRequest(project: ProjectRef, iid: number, body: Record<string, unknown>): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/merge_requests/${iid}`, {
      method: 'PUT',
      body,
      mutating: true,
    });
  }

  public async mergeMergeRequest(project: ProjectRef, iid: number, body: Record<string, unknown>): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/merge_requests/${iid}/merge`, {
      method: 'PUT',
      body,
      mutating: true,
    });
  }

  /**
   * A merge request's comments, from the notes endpoint. System notes share that endpoint and its
   * pagination, and it has no server-side filter for them, so they are dropped here and the limit
   * counts what is kept. See docs/design/0009-merge-request-comments.md.
   */
  public async listMergeRequestNotes(
    project: ProjectRef,
    iid: number,
    options: ListMergeRequestNotesOptions = {},
    limit = 20,
  ): Promise<ListResult> {
    // Unfiltered only when every note is wanted, so that list keeps GitLab's own total.
    const keepsAll = options.includeSystem === true && options.codeOnly !== true;
    return this.collect(
      `/projects/${segment(project)}/merge_requests/${iid}/notes`,
      query({ sort: options.sort, order_by: 'created_at' }),
      limit,
      keepsAll ? undefined : (note): boolean => keepComment(note, options),
    );
  }

  // --- Tags ---

  public async listTags(project: ProjectRef, options: ListTagsOptions = {}, limit = 20): Promise<ListResult> {
    return this.collect(
      `/projects/${segment(project)}/repository/tags`,
      query({ search: options.search, order_by: options.orderBy, sort: options.sort }),
      limit,
    );
  }

  // --- CI/CD ---

  public async listJobs(project: ProjectRef, options: ListJobsOptions = {}, limit = 20): Promise<ListResult> {
    return this.collect(`/projects/${segment(project)}/jobs`, query({ scope: options.scope }), limit);
  }

  /** A job's trace is plain text, sometimes megabytes of it, and is never JSON. */
  public async getJobLog(project: ProjectRef, jobId: number): Promise<string> {
    return this.transport.text({
      method: 'GET',
      path: `${API_BASE}/projects/${segment(project)}/jobs/${jobId}/trace`,
    });
  }

  public async listVariables(project: ProjectRef, limit = 20): Promise<ListResult> {
    return this.collect(`/projects/${segment(project)}/variables`, {}, limit);
  }

  public async listEnvironments(
    project: ProjectRef,
    options: ListEnvironmentsOptions = {},
    limit = 20,
  ): Promise<ListResult> {
    return this.collect(
      `/projects/${segment(project)}/environments`,
      query({ name: options.name, search: options.search, states: options.states }),
      limit,
    );
  }

  // --- Releases ---

  public async listReleases(project: ProjectRef, limit = 20): Promise<ListResult> {
    return this.collect(`/projects/${segment(project)}/releases`, {}, limit);
  }

  /** One release by its tag. A missing release is an `HttpError` with status 404; see `getBranch`. */
  public async getRelease(project: ProjectRef, tagName: string): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/releases/${segment(tagName)}`, { method: 'GET' });
  }

  /**
   * Creates a release. The body is built by `buildReleaseCreateBody`. Replayable, because a second
   * create for the same tag is refused with a 409 rather than duplicated.
   */
  public async createRelease(project: ProjectRef, body: Record<string, unknown>): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/releases`, { method: 'POST', body, mutating: true });
  }

  // --- Configuration: project and group settings ---

  /**
   * Partially updates a project. Only the attributes sent are changed — GitLab does not document
   * that outright, and `test/gitlab-client.test.ts` pins it, because a full-replace PUT would make
   * every baseline apply destructive.
   */
  public async updateProject(project: ProjectRef, body: Record<string, unknown>): Promise<unknown> {
    return this.request(`/projects/${segment(project)}`, { method: 'PUT', body, mutating: true });
  }

  public async getGroup(group: ProjectRef): Promise<unknown> {
    return this.request(`/groups/${segment(group)}`, { method: 'GET' });
  }

  public async updateGroup(group: ProjectRef, body: Record<string, unknown>): Promise<unknown> {
    return this.request(`/groups/${segment(group)}`, { method: 'PUT', body, mutating: true });
  }

  /** Every project in a group, subgroups included — how a baseline names fifty projects at once. */
  public async listGroupProjects(
    group: ProjectRef,
    limit = 500,
    options: ListGroupProjectsOptions = {},
  ): Promise<ListResult> {
    return this.collect(
      `/groups/${segment(group)}/projects`,
      query({
        include_subgroups: true,
        // GitLab reads `archived=false` as "active only" and no parameter as "both".
        archived: options.includeArchived === true ? undefined : false,
        // Sent either way: GitLab's own default for `with_shared` is true.
        with_shared: options.includeShared === true,
        simple: options.simple ?? true,
      }),
      limit,
    );
  }

  // --- Configuration: protected branches and tags ---

  public async listProtectedBranches(project: ProjectRef, limit = 100): Promise<ListResult> {
    return this.collect(`/projects/${segment(project)}/protected_branches`, {}, limit);
  }

  public async protectBranch(project: ProjectRef, body: Record<string, unknown>): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/protected_branches`, {
      method: 'POST',
      body,
      mutating: true,
    });
  }

  /**
   * Changes an existing branch protection in place. This is what keeps a baseline apply safe: the
   * alternative is DELETE followed by POST, which leaves the branch unprotected in between.
   */
  public async patchProtectedBranch(
    project: ProjectRef,
    name: string,
    body: Record<string, unknown>,
  ): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/protected_branches/${segment(name)}`, {
      method: 'PATCH',
      body,
      mutating: true,
    });
  }

  public async unprotectBranch(project: ProjectRef, name: string): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/protected_branches/${segment(name)}`, {
      method: 'DELETE',
      mutating: true,
    });
  }

  public async listProtectedTags(project: ProjectRef, limit = 100): Promise<ListResult> {
    return this.collect(`/projects/${segment(project)}/protected_tags`, {}, limit);
  }

  public async protectTag(project: ProjectRef, body: Record<string, unknown>): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/protected_tags`, { method: 'POST', body, mutating: true });
  }

  public async unprotectTag(project: ProjectRef, name: string): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/protected_tags/${segment(name)}`, {
      method: 'DELETE',
      mutating: true,
    });
  }

  // --- Configuration: approvals and push rules (Premium/Ultimate) ---

  public async getApprovalSettings(project: ProjectRef): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/approvals`, { method: 'GET' });
  }

  /** Approval settings are updated with POST rather than PUT. That is GitLab's shape, not a slip. */
  public async updateApprovalSettings(project: ProjectRef, body: Record<string, unknown>): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/approvals`, { method: 'POST', body, mutating: true });
  }

  /** Includes badges inherited from parent groups, which report `kind: "group"`. */
  public async listBadges(project: ProjectRef, limit = 100): Promise<ListResult> {
    return this.collect(`/projects/${segment(project)}/badges`, {}, limit);
  }

  public async createBadge(project: ProjectRef, body: Record<string, unknown>): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/badges`, { method: 'POST', body, mutating: true });
  }

  public async updateBadge(project: ProjectRef, badgeId: number, body: Record<string, unknown>): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/badges/${badgeId}`, { method: 'PUT', body, mutating: true });
  }

  public async deleteBadge(project: ProjectRef, badgeId: number): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/badges/${badgeId}`, { method: 'DELETE', mutating: true });
  }

  public async listApprovalRules(project: ProjectRef, limit = 100): Promise<ListResult> {
    return this.collect(`/projects/${segment(project)}/approval_rules`, {}, limit);
  }

  public async createApprovalRule(project: ProjectRef, body: Record<string, unknown>): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/approval_rules`, { method: 'POST', body, mutating: true });
  }

  public async updateApprovalRule(
    project: ProjectRef,
    ruleId: number,
    body: Record<string, unknown>,
  ): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/approval_rules/${ruleId}`, {
      method: 'PUT',
      body,
      mutating: true,
    });
  }

  public async deleteApprovalRule(project: ProjectRef, ruleId: number): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/approval_rules/${ruleId}`, {
      method: 'DELETE',
      mutating: true,
    });
  }

  public async getPushRules(project: ProjectRef): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/push_rule`, { method: 'GET' });
  }

  /** POST creates the project push rule set; PUT edits it once one exists. */
  public async createPushRules(project: ProjectRef, body: Record<string, unknown>): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/push_rule`, { method: 'POST', body, mutating: true });
  }

  public async updatePushRules(project: ProjectRef, body: Record<string, unknown>): Promise<unknown> {
    return this.request(`/projects/${segment(project)}/push_rule`, { method: 'PUT', body, mutating: true });
  }

  // --- Search ---

  /**
   * Global, group, or project search. GitLab exposes these as three separate endpoints rather
   * than one endpoint with a filter, and the scopes each accepts differ, so the caller's choice
   * of `project` or `group` selects the route instead of becoming a query parameter.
   */
  public async search(options: SearchOptions, limit = 20): Promise<ListResult> {
    if (options.project !== undefined && options.group !== undefined) {
      throw new ConfigError('Search within a project or within a group, not both.');
    }

    const path =
      options.project !== undefined
        ? `/projects/${segment(options.project)}/search`
        : options.group !== undefined
          ? `/groups/${segment(options.group)}/search`
          : '/search';

    return this.collect(path, query({ scope: options.scope, search: options.search, ref: options.ref }), limit);
  }

  // --- Plumbing ---

  private request<T>(
    path: string,
    call: {
      method: string;
      query?: Record<string, QueryValue>;
      body?: unknown;
      mutating?: boolean;
      replayable?: boolean;
    },
  ): Promise<T> {
    return this.transport.json<T>({ ...call, path: `${API_BASE}${path}` } satisfies JsonCall);
  }

  /**
   * Follows offset pagination until the limit is reached or the instance says there is no next
   * page, and reports which of the two happened. A caller that gets `complete: false` was cut
   * short by its own limit and knows more exists — the alternative, returning a short list with
   * no signal, is how a partial answer gets mistaken for the whole one.
   *
   * With `keep`, only the items it accepts are returned and the limit counts those. Every page is
   * then asked for at full size, because how many of a page will be kept is unknown, and `total`
   * is left undefined, because the instance's count includes the items that were dropped.
   */
  private async collect<T>(
    path: string,
    params: Record<string, QueryValue>,
    limit: number,
    keep?: (item: T) => boolean,
  ): Promise<ListResult<T>> {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new ConfigError(`A limit must be a positive whole number, got ${limit}.`);
    }

    const items: T[] = [];
    let page = 1;
    let pages = 0;
    let total: number | undefined;

    /* Paging is sequential by definition: each request needs the previous page's cursor. */
    /* eslint-disable no-await-in-loop */
    while (items.length < limit && pages < MAX_PAGES) {
      const response = await this.transport.jsonPaged<T[]>({
        method: 'GET',
        path: `${API_BASE}${path}`,
        query: {
          ...params,
          per_page: keep === undefined ? Math.min(MAX_PER_PAGE, limit - items.length) : MAX_PER_PAGE,
          page,
        },
      });
      pages += 1;
      if (keep === undefined) total = response.pagination.total ?? total;

      // Every list endpoint answers with a JSON array. A non-array here means the route matched
      // something else — a redirect to a sign-in page, most often — and slicing it would produce
      // a confidently empty list rather than an error.
      if (!Array.isArray(response.data)) {
        throw new ConfigError(`GET ${path} did not return a list. Check that the URL points at a GitLab instance.`);
      }

      items.push(...(keep === undefined ? response.data : response.data.filter(keep)));

      const nextPage = response.pagination.nextPage;
      // No next-page header, an empty page, or a cursor that fails to advance all mean the same
      // thing: this was the last page. The last of the three matters because a misconfigured
      // reverse proxy that strips or pins the header would otherwise loop until MAX_PAGES.
      if (response.data.length === 0 || nextPage === undefined || nextPage <= page) {
        // A filtered last page can still hold more than the limit; that is a cut, not the end.
        return { items: items.slice(0, limit), total, pages, complete: items.length <= limit };
      }
      page = nextPage;
    }
    /* eslint-enable no-await-in-loop */

    return { items: items.slice(0, limit), total, pages, complete: false };
  }
}

function fileBody(input: WriteFileInput): Record<string, unknown> {
  return {
    branch: input.branch,
    content: input.content,
    commit_message: input.commitMessage,
    ...(input.encoding === undefined ? {} : { encoding: input.encoding }),
    ...(input.authorEmail === undefined ? {} : { author_email: input.authorEmail }),
    ...(input.authorName === undefined ? {} : { author_name: input.authorName }),
    ...(input.startBranch === undefined ? {} : { start_branch: input.startBranch }),
    ...(input.lastCommitId === undefined ? {} : { last_commit_id: input.lastCommitId }),
  };
}
