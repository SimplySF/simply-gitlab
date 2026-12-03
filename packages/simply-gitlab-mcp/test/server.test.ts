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
import { AuthError, ConfigError, HIDDEN, HttpError, NetworkError } from '@simplysf/simply-gitlab-core';
import { respondJson, startTestServer, type TestServer } from '@simplysf/simply-gitlab-core/testing';
import { createContext } from '../src/context.js';
import { invokeTool, mapError, selectTools } from '../src/server.js';
import { TOOLS, type ToolSpec } from '../src/tools.js';

let server: TestServer;

beforeEach(async () => {
  server = await startTestServer();
});

afterEach(async () => {
  await server.close();
});

function context(overrides: Record<string, string> = {}) {
  return createContext({
    allowWrites: true,
    env: { SIMPLY_GITLAB_URL: server.baseUrl, SIMPLY_GITLAB_TOKEN: 'glpat-testing', ...overrides },
  });
}

function spec(name: string): ToolSpec {
  const found = TOOLS.find((tool) => tool.name === name);
  if (found === undefined) throw new Error(`no such tool: ${name}`);
  return found;
}

/** The JSON an isError result carries, or the payload a successful one does. */
function payload(result: { content: Array<{ type: string; text?: string }> }): unknown {
  return JSON.parse(result.content[0]?.text ?? 'null');
}

describe('selectTools', () => {
  it('registers only read tools by default', () => {
    expect(selectTools(false).every((tool) => tool.kind === 'read')).toBe(true);
  });

  it('registers the comment list without --allow-writes', () => {
    expect(selectTools(false).map((tool) => tool.name)).toContain('gitlab_mr_comment_list');
  });

  it('registers everything with --allow-writes', () => {
    expect(selectTools(true)).toHaveLength(TOOLS.length);
    expect(selectTools(false).length).toBeLessThan(TOOLS.length);
  });

  it('registers a destructive tool only with --allow-writes', () => {
    expect(selectTools(false).map((tool) => tool.name)).not.toContain('gitlab_mr_merge');
    expect(selectTools(true).map((tool) => tool.name)).toContain('gitlab_mr_merge');
  });
});

describe('invokeTool', () => {
  it('returns the raw GitLab payload as JSON text', async () => {
    server.route('/api/v4/projects/group%2Fproject', (_req, res) => {
      respondJson(res, 200, { id: 7, path_with_namespace: 'group/project' });
    });

    const result = await invokeTool(spec('gitlab_project_view'), context(), { project: 'group/project' });

    expect(result.isError).toBeUndefined();
    expect(payload(result)).toEqual({ id: 7, path_with_namespace: 'group/project' });
  });

  it('applies the read-only guard before the request, exactly as the CLI does', async () => {
    const result = await invokeTool(spec('gitlab_branch_create'), context({ SIMPLY_GITLAB_READ_ONLY: '1' }), {
      project: 'group/project',
      branch: 'x',
      ref: 'main',
    });

    expect(result.isError).toBe(true);
    expect(payload(result)).toMatchObject({ code: 'config' });
    expect(server.requests).toHaveLength(0);
  });

  it('sends nothing for a dry run', async () => {
    const result = await invokeTool(spec('gitlab_mr_create'), context(), {
      project: 'group/project',
      sourceBranch: 'feature',
      targetBranch: 'main',
      title: 'feat: thing',
      dryRun: true,
    });

    expect(payload(result)).toMatchObject({ source_branch: 'feature', title: 'feat: thing' });
    expect(server.requests).toHaveLength(0);
  });

  it('refuses a merge that was not confirmed, before sending anything', async () => {
    const result = await invokeTool(spec('gitlab_mr_merge'), context(), { project: 'group/project', mr: 42 });

    expect(result.isError).toBe(true);
    expect(JSON.stringify(payload(result))).toMatch(/confirm: true/);
    expect(server.requests).toHaveLength(0);
  });

  it('previews a merge without confirm, and sends a confirmed one', async () => {
    server.route('/api/v4/projects/group%2Fproject/merge_requests/42/merge', (_req, res) => {
      respondJson(res, 200, { iid: 42, state: 'merged' });
    });

    const preview = await invokeTool(spec('gitlab_mr_merge'), context(), {
      project: 'group/project',
      mr: 42,
      squash: true,
      dryRun: true,
    });
    expect(payload(preview)).toStrictEqual({ squash: true });
    expect(server.requests).toHaveLength(0);

    const merged = await invokeTool(spec('gitlab_mr_merge'), context(), {
      project: 'group/project',
      mr: 42,
      confirm: true,
    });
    expect(payload(merged)).toMatchObject({ state: 'merged' });
    expect(server.requests[0]).toMatchObject({ method: 'PUT' });
  });

  it('refuses a branch delete that was not confirmed, before reading anything', async () => {
    const result = await invokeTool(spec('gitlab_branch_delete'), context(), {
      project: 'group/project',
      branch: 'feature/done',
    });

    expect(result.isError).toBe(true);
    expect(JSON.stringify(payload(result))).toMatch(/confirm: true/);
    expect(server.requests).toHaveLength(0);
  });

  it('previews a branch delete with its tip, and deletes a confirmed one', async () => {
    const sha = 'c'.repeat(40);
    server.route('/api/v4/projects/group%2Fproject/repository/branches/feature%2Fdone', (req, res) => {
      if (req.method === 'DELETE') {
        res.writeHead(204);
        res.end();
        return;
      }
      respondJson(res, 200, { name: 'feature/done', commit: { id: sha } });
    });

    const preview = await invokeTool(spec('gitlab_branch_delete'), context(), {
      project: 'group/project',
      branch: 'feature/done',
      dryRun: true,
    });
    expect(payload(preview)).toStrictEqual({ branch: 'feature/done', commit: sha, deleted: false });
    expect(server.requests.map((request) => request.method)).toEqual(['GET']);

    const deleted = await invokeTool(spec('gitlab_branch_delete'), context(), {
      project: 'group/project',
      branch: 'feature/done',
      confirm: true,
    });
    expect(payload(deleted)).toStrictEqual({ branch: 'feature/done', commit: sha, deleted: true });
    expect(server.requests.map((request) => request.method)).toEqual(['GET', 'GET', 'DELETE']);
  });

  it('hides CI variable values with no way to ask for them', async () => {
    server.route('/api/v4/projects/group%2Fproject/variables', (_req, res) => {
      respondJson(res, 200, [{ key: 'DEPLOY_KEY', value: 'a-real-secret', masked: true }]);
    });

    const result = await invokeTool(spec('gitlab_ci_variable_list'), context(), { project: 'group/project' });

    expect(JSON.stringify(payload(result))).not.toContain('a-real-secret');
    expect(payload(result)).toMatchObject({ items: [{ key: 'DEPLOY_KEY', value: HIDDEN }] });
  });

  it('lists only the code comments on a merge request with codeOnly', async () => {
    server.route('/api/v4/projects/group%2Fproject/merge_requests/42/notes', (_req, res) => {
      respondJson(res, 200, [
        { id: 1, type: null, system: false, body: 'Looks good' },
        { id: 2, type: 'DiffNote', system: false, body: 'Off by one', position: { new_path: 'a.ts', new_line: 3 } },
        { id: 3, type: null, system: true, body: 'added 3 commits' },
      ]);
    });

    const result = await invokeTool(spec('gitlab_mr_comment_list'), context(), {
      project: 'group/project',
      mr: 42,
      codeOnly: true,
    });

    expect(payload(result)).toMatchObject({ items: [{ id: 2, position: { new_path: 'a.ts' } }], complete: true });
  });

  it('refuses codeOnly with includeSystem before making a request', async () => {
    const result = await invokeTool(spec('gitlab_mr_comment_list'), context(), {
      project: 'group/project',
      mr: 42,
      codeOnly: true,
      includeSystem: true,
    });

    expect(payload(result)).toMatchObject({ code: 'config' });
    expect(server.requests).toHaveLength(0);
  });

  it('reports a failure as an isError result rather than throwing', async () => {
    server.route('/api/v4/projects/group%2Fproject', (_req, res) => {
      respondJson(res, 404, { message: '404 Project Not Found' });
    });

    const result = await invokeTool(spec('gitlab_project_view'), context(), { project: 'group/project' });

    expect(result.isError).toBe(true);
    expect(payload(result)).toMatchObject({ code: 'error', status: 404 });
  });
});

describe('mapError', () => {
  const env = { SIMPLY_GITLAB_TOKEN: 'glpat-0123456789' };

  it('maps each error class onto a stable code and exit code', () => {
    expect(mapError(new ConfigError('bad'), { env })).toMatchObject({ code: 'config', exitCode: 2 });
    expect(mapError(new AuthError('denied', 401), { env })).toMatchObject({ code: 'auth', exitCode: 3, status: 401 });
    expect(mapError(new HttpError('boom', 500), { env })).toMatchObject({ code: 'error', exitCode: 1, status: 500 });
    expect(mapError(new TypeError('bug'), { env })).toMatchObject({ code: 'error', name: 'Error', exitCode: 1 });
  });

  it('redacts the token out of the message and the body alike', () => {
    // A message that was redacted while the body beside it went out clean is still a disclosure.
    const error = new HttpError('rejected glpat-0123456789', 400, { message: 'glpat-0123456789 is invalid' });
    const mapped = mapError(error, { env });

    expect(mapped.message).not.toContain('glpat-0123456789');
    expect(JSON.stringify(mapped.body)).not.toContain('glpat-0123456789');
  });
});

describe('mapError: maybeApplied', () => {
  const env = {};

  it('carries maybeApplied from an HttpError or a NetworkError that set it', () => {
    expect(mapError(new HttpError('boom', 502, undefined, true), { env })).toMatchObject({ maybeApplied: true });
    expect(mapError(new NetworkError('reset', true), { env })).toMatchObject({ maybeApplied: true });
  });

  it('leaves the field out entirely when it is not set', () => {
    expect(mapError(new HttpError('boom', 502), { env })).not.toHaveProperty('maybeApplied');
    expect(mapError(new NetworkError('down'), { env })).not.toHaveProperty('maybeApplied');
  });
});

describe('the tools added with 0013', () => {
  it('previews a release create without sending it', async () => {
    const result = await invokeTool(spec('gitlab_release_create'), context(), {
      project: 'group/project',
      tag: 'v2.0.0',
      ref: 'main',
      dryRun: true,
    });

    expect(payload(result)).toStrictEqual({ tag_name: 'v2.0.0', ref: 'main' });
    expect(server.requests).toHaveLength(0);
  });

  it('compares two refs and rechecks a merge status when asked', async () => {
    server.route('/api/v4/projects/group%2Fproject/repository/compare', (_req, res) => {
      respondJson(res, 200, { commits: [] });
    });
    server.route('/api/v4/projects/group%2Fproject/merge_requests/3', (_req, res) => {
      respondJson(res, 200, { iid: 3 });
    });

    await invokeTool(spec('gitlab_commit_compare'), context(), { project: 'group/project', from: 'a', to: 'b' });
    await invokeTool(spec('gitlab_mr_view'), context(), { project: 'group/project', mr: 3, recheck: true });

    expect(server.requests[0]?.url).toContain('from=a&to=b');
    expect(server.requests[1]?.url).toContain('with_merge_status_recheck=true');
  });

  it('sends a job token as JOB-TOKEN when the environment says so', async () => {
    let headers: Record<string, unknown> = {};
    server.route('/api/v4/projects/group%2Fproject/repository/branches/main', (req, res) => {
      headers = req.headers;
      respondJson(res, 200, { name: 'main' });
    });

    await invokeTool(spec('gitlab_branch_view'), context({ SIMPLY_GITLAB_TOKEN_KIND: 'job' }), {
      project: 'group/project',
      branch: 'main',
    });

    expect(headers['job-token']).toBe('glpat-testing');
  });
});

describe('the tools added with 0014', () => {
  it('returns the authenticated user', async () => {
    server.route('/api/v4/user', (_req, res) => respondJson(res, 200, { id: 7, username: 'ada' }));

    const result = await invokeTool(spec('gitlab_user_view'), context(), {});

    expect(payload(result)).toMatchObject({ username: 'ada' });
  });

  it('reports a non-member as a normal result, not an error', async () => {
    server.route('/api/v4/groups/platform%2Fsalesforce', (_req, res) =>
      respondJson(res, 200, { id: 42, full_path: 'platform/salesforce' }),
    );
    server.route('/api/v4/user', (_req, res) => respondJson(res, 200, { id: 7, username: 'ada' }));
    server.route('/api/v4/groups/platform%2Fsalesforce/members/all/7', (_req, res) => respondJson(res, 404, {}));

    const result = await invokeTool(spec('gitlab_group_member_check'), context(), { group: 'platform/salesforce' });

    expect(result.isError).toBeUndefined();
    expect(payload(result)).toMatchObject({ member: false, group: 'platform/salesforce' });
  });
});
