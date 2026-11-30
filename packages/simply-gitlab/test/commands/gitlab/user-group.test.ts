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

// The commands added with docs/design/0014-user-and-group-membership.md.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { respondJson, startTestServer, type TestServer } from '@simplysf/simply-gitlab-core/testing';
import GitlabGroupMemberCheck from '../../../src/commands/gitlab/group/member/check.js';
import GitlabUserView from '../../../src/commands/gitlab/user/view.js';

let server: TestServer;

beforeEach(async () => {
  server = await startTestServer();
});

afterEach(async () => {
  await server.close();
});

function argv(...extra: string[]): string[] {
  return ['--gitlab-url', server.baseUrl, '--gitlab-token', 'glpat-testing', ...extra];
}

const GROUP = '/api/v4/groups/platform%2Fsalesforce';

describe('gitlab user view', () => {
  it('returns the user the token belongs to', async () => {
    server.route('/api/v4/user', (_req, res) => respondJson(res, 200, { id: 7, username: 'ada', name: 'Ada' }));

    await expect(GitlabUserView.run(argv())).resolves.toMatchObject({ id: 7, username: 'ada' });
  });
});

describe('gitlab group member check', () => {
  beforeEach(() => {
    server.route(GROUP, (_req, res) => respondJson(res, 200, { id: 42, full_path: 'platform/salesforce' }));
    server.route('/api/v4/user', (_req, res) => respondJson(res, 200, { id: 7, username: 'ada' }));
  });

  it('reports the authenticated user as a member', async () => {
    server.route(`${GROUP}/members/all/7`, (_req, res) => respondJson(res, 200, { id: 7, access_level: 30 }));

    await expect(GitlabGroupMemberCheck.run(argv('--group', 'platform/salesforce'))).resolves.toMatchObject({
      member: true,
      accessLevelName: 'Developer',
      inherited: true,
    });
  });

  it('answers "not a member" without failing', async () => {
    server.route(`${GROUP}/members/all/7`, (_req, res) => respondJson(res, 404, { message: '404 Not found' }));

    await expect(GitlabGroupMemberCheck.run(argv('--group', 'platform/salesforce'))).resolves.toMatchObject({
      member: false,
    });
  });

  it('checks another user by username, counting only direct membership with --direct', async () => {
    server.route('/api/v4/users', (_req, res) => respondJson(res, 200, [{ id: 31, username: 'grace' }]));
    server.route(`${GROUP}/members/31`, (_req, res) => respondJson(res, 200, { id: 31, access_level: 40 }));

    const membership = await GitlabGroupMemberCheck.run(
      argv('--group', 'platform/salesforce', '--user', 'grace', '--direct'),
    );

    expect(membership).toMatchObject({ member: true, inherited: false, user: { id: 31 } });
  });
});
