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

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GitLabClient } from '../src/gitlab-client.js';
import { ConfigError, HttpError } from '../src/errors.js';
import { respondJson, startTestServer, type TestServer } from '../src/testing.js';

let server: TestServer;

beforeEach(async () => {
  server = await startTestServer();
});

afterEach(async () => {
  await server.close();
});

function client(): GitLabClient {
  return new GitLabClient({ url: server.baseUrl, token: 'glpat-0123456789abcdef' });
}

/** Answers one page of `count` items, advertising `next` as the following page. */
function page(count: number, next: number | undefined, total: number) {
  return (_req: unknown, res: Parameters<Parameters<TestServer['route']>[1]>[1]): void => {
    const headers: Record<string, string> = { 'content-type': 'application/json', 'x-total': String(total) };
    if (next !== undefined) headers['x-next-page'] = String(next);
    res.writeHead(200, headers);
    res.end(JSON.stringify(Array.from({ length: count }, (_, index) => ({ id: index }))));
  };
}

describe('GitLabClient addressing', () => {
  it('URL-encodes a project path so a slash does not become a route', async () => {
    server.route('/api/v4/projects/group%2Fsub%2Fproject', (_req, res) => {
      respondJson(res, 200, { id: 7 });
    });

    await expect(client().getProject('group/sub/project')).resolves.toEqual({ id: 7 });
  });

  it('sends the token as PRIVATE-TOKEN', async () => {
    let seen: string | undefined;
    server.route('/api/v4/projects/1', (req, res) => {
      seen = req.headers['private-token'] as string;
      respondJson(res, 200, {});
    });

    await client().getProject(1);
    expect(seen).toBe('glpat-0123456789abcdef');
  });

  it('refuses an empty project reference rather than requesting /projects/', async () => {
    await expect(client().getProject('  ')).rejects.toBeInstanceOf(ConfigError);
  });

  it('creates a project with a POST to /projects, sending the body as given', async () => {
    let received: unknown;
    server.route('/api/v4/projects', (_req, res, body) => {
      received = JSON.parse(body) as unknown;
      respondJson(res, 201, { id: 4711, import_status: 'scheduled' });
    });

    await expect(client().createProject({ name: 'x', template_name: 'express' })).resolves.toEqual({
      id: 4711,
      import_status: 'scheduled',
    });
    expect(received).toStrictEqual({ name: 'x', template_name: 'express' });
    expect(server.requests[0]?.method).toBe('POST');
  });

  it('URL-encodes a namespace path, which the same route accepts beside an id', async () => {
    server.route('/api/v4/namespaces/platform%2Fapps', (_req, res) => {
      respondJson(res, 200, { id: 12, kind: 'group' });
    });

    await expect(client().getNamespace('platform/apps')).resolves.toEqual({ id: 12, kind: 'group' });
  });

  it('encodes a file path, including its slashes', async () => {
    server.route('/api/v4/projects/1/repository/files/src%2Findex.ts', (req, res) => {
      respondJson(res, 200, { url: req.url });
    });

    await expect(client().getFile(1, 'src/index.ts', { ref: 'main' })).resolves.toEqual({
      url: '/api/v4/projects/1/repository/files/src%2Findex.ts?ref=main',
    });
  });
});

describe('GitLabClient pagination', () => {
  it('follows pages until the limit and reports being cut short', async () => {
    let call = 0;
    server.route('/api/v4/projects', (req, res) => {
      call += 1;
      // Always another page, so the only thing that can stop the walk is the caller's limit.
      page(2, call + 1, 99)(req, res);
    });

    const result = await client().listProjects({}, 5);

    expect(result.items).toHaveLength(5);
    expect(result.total).toBe(99);
    expect(result.complete).toBe(false);
  });

  it('stops and reports complete when the instance says there is no next page', async () => {
    server.route('/api/v4/projects', page(2, undefined, 2));

    const result = await client().listProjects({}, 50);

    expect(result.items).toHaveLength(2);
    expect(result.pages).toBe(1);
    expect(result.complete).toBe(true);
  });

  it('stops rather than looping when a proxy pins the next-page header', async () => {
    // x-next-page that never advances would otherwise spin until the page cap.
    server.route('/api/v4/projects', page(2, 1, 100));

    const result = await client().listProjects({}, 50);

    expect(result.pages).toBe(1);
    expect(result.complete).toBe(true);
  });

  it('never asks for more than GitLab will give in one page', async () => {
    server.route('/api/v4/projects', (req, res) => {
      respondJson(res, 200, [{ url: req.url }]);
    });

    const result = await client().listProjects({}, 5000);
    expect(JSON.stringify(result.items)).toContain('per_page=100');
  });

  it('refuses a limit that is not a positive whole number', async () => {
    await expect(client().listProjects({}, 0)).rejects.toBeInstanceOf(ConfigError);
  });

  it('refuses a list response that is not a list', async () => {
    // A sign-in page redirect answers 200 with HTML; slicing it would yield a confident empty list.
    server.route('/api/v4/projects', (_req, res) => {
      respondJson(res, 200, { message: 'not a list' });
    });

    await expect(client().listProjects({}, 5)).rejects.toThrow(/did not return a list/);
  });
});

describe('GitLabClient.search', () => {
  it('uses the global endpoint when neither project nor group is named', async () => {
    server.route('/api/v4/search', (_req, res) => {
      respondJson(res, 200, [{ id: 1 }]);
    });

    await expect(client().search({ scope: 'projects', search: 'x' }, 5)).resolves.toMatchObject({ pages: 1 });
  });

  it('uses the project endpoint when a project is named', async () => {
    server.route('/api/v4/projects/group%2Fproject/search', (_req, res) => {
      respondJson(res, 200, [{ id: 1 }]);
    });

    await expect(client().search({ scope: 'blobs', search: 'x', project: 'group/project' }, 5)).resolves.toMatchObject({
      pages: 1,
    });
  });

  it('uses the group endpoint when a group is named', async () => {
    server.route('/api/v4/groups/my-group/search', (_req, res) => {
      respondJson(res, 200, []);
    });

    await expect(client().search({ scope: 'issues', search: 'x', group: 'my-group' }, 5)).resolves.toMatchObject({
      pages: 1,
    });
  });

  it('refuses both at once rather than silently preferring one', async () => {
    await expect(client().search({ scope: 'issues', search: 'x', project: 'a', group: 'b' }, 5)).rejects.toThrow(
      /not both/,
    );
  });
});

describe('GitLabClient configuration endpoints', () => {
  it('sends only the attributes given to updateProject', async () => {
    // The design rests on PUT /projects/:id being a partial update. GitLab does not document that
    // outright, so it is pinned here: if it were ever a full replace, every apply would be
    // destructive and this test is what would say so.
    let received: unknown;
    server.route('/api/v4/projects/1', (req, res, body) => {
      received = body === '' ? undefined : (JSON.parse(body) as unknown);
      respondJson(res, 200, { id: 1 });
    });

    await client().updateProject(1, { merge_method: 'ff' });

    expect(received).toStrictEqual({ merge_method: 'ff' });
    expect(server.requests[0]?.method).toBe('PUT');
  });

  it('patches a protected branch in place, encoding the branch name', async () => {
    server.route('/api/v4/projects/1/protected_branches/release%2Fnext', (req, res) => {
      respondJson(res, 200, { method: req.method });
    });

    await expect(client().patchProtectedBranch(1, 'release/next', { allow_force_push: false })).resolves.toEqual({
      method: 'PATCH',
    });
  });

  it('updates approval settings with POST, which is the shape GitLab takes', async () => {
    server.route('/api/v4/projects/1/approvals', (req, res) => {
      respondJson(res, 200, { method: req.method });
    });

    await expect(client().updateApprovalSettings(1, { reset_approvals_on_push: true })).resolves.toEqual({
      method: 'POST',
    });
  });

  it('lists a group including its subgroups', async () => {
    server.route('/api/v4/groups/platform/projects', (req, res) => {
      respondJson(res, 200, [{ id: 1, path_with_namespace: 'platform/api', url: req.url }]);
    });

    const result = await client().listGroupProjects('platform');

    expect(result.items).toHaveLength(1);
    expect(server.requests[0]?.url).toContain('include_subgroups=true');
  });
});

describe('GitLabClient job tokens', () => {
  it('sends a job token as JOB-TOKEN and nothing as PRIVATE-TOKEN', async () => {
    let headers: Record<string, unknown> = {};
    server.route('/api/v4/projects/1', (req, res) => {
      headers = req.headers;
      respondJson(res, 200, {});
    });

    await new GitLabClient({ url: server.baseUrl, token: 'ci-job-token', tokenKind: 'job' }).getProject(1);

    expect(headers['job-token']).toBe('ci-job-token');
    expect(headers['private-token']).toBeUndefined();
  });
});

describe('GitLabClient reads for library callers', () => {
  it('gets one branch by exact name, encoding a slash in it', async () => {
    server.route('/api/v4/projects/group%2Fproject/repository/branches/release%2F1.2', (_req, res) => {
      respondJson(res, 200, { name: 'release/1.2' });
    });

    await expect(client().getBranch('group/project', 'release/1.2')).resolves.toEqual({ name: 'release/1.2' });
  });

  it('reports a missing branch as a 404 HttpError rather than as "no"', async () => {
    const error = await client()
      .getBranch(1, 'gone')
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).status).toBe(404);
  });

  it('deletes one branch with DELETE, encoding a slash in its name', async () => {
    server.route(
      '/api/v4/projects/group%2Fproject/repository/branches/branch-sync%2Fenvironment%2Fuat',
      (_req, res) => {
        res.writeHead(204);
        res.end();
      },
    );

    await client().deleteBranch('group/project', 'branch-sync/environment/uat');

    expect(server.requests[0]?.method).toBe('DELETE');
  });

  it('reports deleting a missing branch as a 404 HttpError, for the caller to decide', async () => {
    const error = await client()
      .deleteBranch(1, 'gone')
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).status).toBe(404);
  });

  it('compares two refs, sending straight only when asked', async () => {
    server.route('/api/v4/projects/1/repository/compare', (_req, res) => {
      respondJson(res, 200, { commits: [], diffs: [] });
    });

    await client().compare(1, 'v1.0.0', 'main');
    await client().compare(1, 'v1.0.0', 'main', { straight: true });

    expect(server.requests[0]?.url).toBe('/api/v4/projects/1/repository/compare?from=v1.0.0&to=main');
    expect(server.requests[1]?.url).toBe('/api/v4/projects/1/repository/compare?from=v1.0.0&to=main&straight=true');
  });

  it('reads a file raw, as text and without JSON parsing', async () => {
    server.route('/api/v4/projects/1/repository/files/config%2Fsfdx-project.json/raw', (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('{ "not": "parsed" ');
    });

    await expect(client().getRawFile(1, 'config/sfdx-project.json', { ref: 'main' })).resolves.toBe(
      '{ "not": "parsed" ',
    );
    expect(server.requests[0]?.url).toContain('?ref=main');
  });

  it('gets and creates a release, encoding the tag', async () => {
    server.route('/api/v4/projects/1/releases/v1.0.0%2Bbuild', (_req, res) => {
      respondJson(res, 200, { tag_name: 'v1.0.0+build' });
    });
    server.route('/api/v4/projects/1/releases', (_req, res, body) => {
      respondJson(res, 201, JSON.parse(body) as unknown);
    });

    await expect(client().getRelease(1, 'v1.0.0+build')).resolves.toEqual({ tag_name: 'v1.0.0+build' });
    await expect(client().createRelease(1, { tag_name: 'v2', name: 'Two' })).resolves.toEqual({
      tag_name: 'v2',
      name: 'Two',
    });
    expect(server.requests[1]?.method).toBe('POST');
  });

  it('asks for a merge status recheck only when told to', async () => {
    server.route('/api/v4/projects/1/merge_requests/5', (_req, res) => {
      respondJson(res, 200, { iid: 5 });
    });

    await client().getMergeRequest(1, 5);
    await client().getMergeRequest(1, 5, { recheckMergeStatus: true });

    expect(server.requests[0]?.url).toBe('/api/v4/projects/1/merge_requests/5');
    expect(server.requests[1]?.url).toBe('/api/v4/projects/1/merge_requests/5?with_merge_status_recheck=true');
  });

  it('keeps the group listing defaults, and drops them only when asked', async () => {
    server.route('/api/v4/groups/platform/projects', (_req, res) => {
      respondJson(res, 200, []);
    });

    await client().listGroupProjects('platform');
    await client().listGroupProjects('platform', 500, { simple: false, includeArchived: true, includeShared: true });

    const [defaults, full] = server.requests.map((request) => new URL(request.url, 'http://x').searchParams);
    expect(defaults?.get('simple')).toBe('true');
    expect(defaults?.get('archived')).toBe('false');
    // Sent explicitly, because GitLab's own default for with_shared is true.
    expect(defaults?.get('with_shared')).toBe('false');
    expect(full?.get('simple')).toBe('false');
    expect(full?.has('archived')).toBe(false);
    expect(full?.get('with_shared')).toBe('true');
    expect(full?.get('include_subgroups')).toBe('true');
  });
});

describe('GitLabClient.createCommit', () => {
  it('does not send a commit twice after a 5xx, and marks the error maybeApplied', async () => {
    server.route('/api/v4/projects/1/repository/commits', (_req, res) => {
      respondJson(res, 502, {});
    });

    const error = await client()
      .createCommit(1, { branch: 'main', commit_message: 'm', actions: [] })
      .catch((caught: unknown) => caught);

    expect((error as HttpError).maybeApplied).toBe(true);
    expect(server.requests).toHaveLength(1);
  });
});
