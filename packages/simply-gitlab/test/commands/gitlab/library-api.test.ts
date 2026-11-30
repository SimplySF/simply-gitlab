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

// The commands added with docs/design/0013-library-consumer-api.md.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { respondJson, startTestServer, type TestServer } from '@simplysf/simply-gitlab-core/testing';
import GitlabBranchView from '../../../src/commands/gitlab/branch/view.js';
import GitlabCommitCompare from '../../../src/commands/gitlab/commit/compare.js';
import GitlabMrView from '../../../src/commands/gitlab/mr/view.js';
import GitlabReleaseCreate from '../../../src/commands/gitlab/release/create.js';
import GitlabReleaseView from '../../../src/commands/gitlab/release/view.js';

let server: TestServer;

beforeEach(async () => {
  server = await startTestServer();
});

afterEach(async () => {
  await server.close();
});

function argv(...extra: string[]): string[] {
  return ['--gitlab-url', server.baseUrl, '--gitlab-token', 'glpat-testing', '--project', 'group/project', ...extra];
}

const PROJECT = '/api/v4/projects/group%2Fproject';

describe('gitlab branch view', () => {
  it('looks the branch up by exact name, encoding a slash in it', async () => {
    server.route(`${PROJECT}/repository/branches/release%2F1.2`, (_req, res) => {
      respondJson(res, 200, { name: 'release/1.2', protected: true, commit: { id: 'abc' } });
    });

    const branch = (await GitlabBranchView.run(argv('--branch', 'release/1.2'))) as { name: string };

    expect(branch.name).toBe('release/1.2');
  });
});

describe('gitlab commit compare', () => {
  it('sends from and to, and straight only when asked', async () => {
    server.route(`${PROJECT}/repository/compare`, (_req, res) => {
      respondJson(res, 200, { commits: [{ short_id: 'abc', title: 'feat' }], diffs: [{}] });
    });

    await GitlabCommitCompare.run(argv('--from', 'v1.0.0', '--to', 'main'));
    await GitlabCommitCompare.run(argv('--from', 'v1.0.0', '--to', 'main', '--straight'));

    const [merged, straight] = server.requests.map((request) => new URL(request.url, 'http://x').searchParams);
    expect(merged?.get('from')).toBe('v1.0.0');
    expect(merged?.get('to')).toBe('main');
    expect(merged?.has('straight')).toBe(false);
    expect(straight?.get('straight')).toBe('true');
  });
});

describe('gitlab mr view --recheck', () => {
  it('asks GitLab to recheck the merge status only with the flag', async () => {
    server.route(`${PROJECT}/merge_requests/5`, (_req, res) => {
      respondJson(res, 200, { iid: 5 });
    });

    await GitlabMrView.run(argv('--mr', '5'));
    await GitlabMrView.run(argv('--mr', '5', '--recheck'));

    expect(server.requests[0]?.url).not.toContain('with_merge_status_recheck');
    expect(server.requests[1]?.url).toContain('with_merge_status_recheck=true');
  });
});

describe('gitlab release view', () => {
  it('looks the release up by tag', async () => {
    server.route(`${PROJECT}/releases/v1.2.0`, (_req, res) => {
      respondJson(res, 200, { tag_name: 'v1.2.0', name: '1.2.0' });
    });

    await expect(GitlabReleaseView.run(argv('--tag', 'v1.2.0'))).resolves.toMatchObject({ name: '1.2.0' });
  });
});

describe('gitlab release create', () => {
  it('sends nothing on a dry run and returns the body it would send', async () => {
    const body = await GitlabReleaseCreate.run(
      argv('--tag', 'v1.3.0', '--ref', 'main', '--milestone', 'M1', '--milestone', 'M2', '--dry-run'),
    );

    expect(body).toStrictEqual({ tag_name: 'v1.3.0', ref: 'main', milestones: ['M1', 'M2'] });
    expect(server.requests).toHaveLength(0);
  });

  it('refuses a create without a tag, naming the flag', async () => {
    await expect(GitlabReleaseCreate.run(argv('--name', 'x', '--dry-run'))).rejects.toThrow(/pass --tag/);
  });

  it('posts the release', async () => {
    server.route(`${PROJECT}/releases`, (_req, res, body) => {
      respondJson(res, 201, JSON.parse(body) as unknown);
    });

    await GitlabReleaseCreate.run(argv('--tag', 'v1.3.0', '--name', '1.3.0', '--description', 'Notes.'));

    expect(server.requests[0]?.method).toBe('POST');
    expect(JSON.parse(server.requests[0]?.body ?? '')).toStrictEqual({
      tag_name: 'v1.3.0',
      name: '1.3.0',
      description: 'Notes.',
    });
  });
});

describe('--gitlab-token-kind', () => {
  it('sends a job token as JOB-TOKEN', async () => {
    let headers: Record<string, unknown> = {};
    server.route(`${PROJECT}/releases/v1`, (req, res) => {
      headers = req.headers;
      respondJson(res, 200, {});
    });

    await GitlabReleaseView.run(argv('--tag', 'v1', '--gitlab-token-kind', 'job'));

    expect(headers['job-token']).toBe('glpat-testing');
    expect(headers['private-token']).toBeUndefined();
  });

  it('rejects a kind it does not know before sending anything', async () => {
    await expect(GitlabReleaseView.run(argv('--tag', 'v1', '--gitlab-token-kind', 'oauth'))).rejects.toThrow();
    expect(server.requests).toHaveLength(0);
  });
});
