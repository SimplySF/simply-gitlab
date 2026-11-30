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
import { ConfigError, HttpError } from '../src/errors.js';
import { GitLabClient } from '../src/gitlab-client.js';
import { accessLevelName, checkGroupMembership, resolveUserId } from '../src/groups.js';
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

const GROUP = '/api/v4/groups/platform%2Fsalesforce';

/** The group exists and the token belongs to user 7, `ada`. */
function routeGroupAndCurrentUser(): void {
  server.route(GROUP, (_req, res) => respondJson(res, 200, { id: 42, full_path: 'platform/salesforce' }));
  server.route('/api/v4/user', (_req, res) => respondJson(res, 200, { id: 7, username: 'ada' }));
}

describe('accessLevelName', () => {
  it.each([
    [10, 'Guest'],
    [30, 'Developer'],
    [50, 'Owner'],
    [5, 'Minimal access'],
    [99, 'Level 99'],
  ])('names %i as %s', (level, name) => {
    expect(accessLevelName(level)).toBe(name);
  });
});

describe('resolveUserId', () => {
  it('passes a numeric id through without a request', async () => {
    await expect(resolveUserId(client(), 12)).resolves.toBe(12);
    await expect(resolveUserId(client(), ' 12 ')).resolves.toBe(12);
    expect(server.requests).toHaveLength(0);
  });

  it('looks a username up', async () => {
    server.route('/api/v4/users', (_req, res) => respondJson(res, 200, [{ id: 31, username: 'grace' }]));

    await expect(resolveUserId(client(), 'grace')).resolves.toBe(31);
    expect(server.requests[0]?.url).toBe('/api/v4/users?username=grace');
  });

  it('names a username that matches no one, instead of letting it read as "not a member"', async () => {
    server.route('/api/v4/users', (_req, res) => respondJson(res, 200, []));

    await expect(resolveUserId(client(), 'nobody')).rejects.toThrow(ConfigError);
    await expect(resolveUserId(client(), 'nobody')).rejects.toThrow('No GitLab user has the username "nobody".');
  });
});

describe('checkGroupMembership', () => {
  it('reports the authenticated user as a member, with the access level named', async () => {
    routeGroupAndCurrentUser();
    server.route(`${GROUP}/members/all/7`, (_req, res) =>
      respondJson(res, 200, { id: 7, username: 'ada', access_level: 30, state: 'active' }),
    );

    await expect(checkGroupMembership(client(), 'platform/salesforce')).resolves.toStrictEqual({
      group: 'platform/salesforce',
      user: { id: 7, username: 'ada' },
      member: true,
      accessLevel: 30,
      accessLevelName: 'Developer',
      state: 'active',
      inherited: true,
    });
  });

  it('answers "not a member" on a 404 from the member endpoint', async () => {
    routeGroupAndCurrentUser();
    server.route(`${GROUP}/members/all/7`, (_req, res) => respondJson(res, 404, { message: '404 Not found' }));

    const membership = await checkGroupMembership(client(), 'platform/salesforce');

    expect(membership.member).toBe(false);
    expect(membership.accessLevel).toBeUndefined();
  });

  it('does not count a membership that is still awaiting approval', async () => {
    routeGroupAndCurrentUser();
    server.route(`${GROUP}/members/all/7`, (_req, res) =>
      respondJson(res, 200, { id: 7, access_level: 30, membership_state: 'awaiting' }),
    );

    await expect(checkGroupMembership(client(), 'platform/salesforce')).resolves.toMatchObject({
      member: false,
      state: 'awaiting',
      accessLevelName: 'Developer',
    });
  });

  it('does not count access level 0', async () => {
    routeGroupAndCurrentUser();
    server.route(`${GROUP}/members/all/7`, (_req, res) => respondJson(res, 200, { id: 7, access_level: 0 }));

    await expect(checkGroupMembership(client(), 'platform/salesforce')).resolves.toMatchObject({ member: false });
  });

  it('reads only direct membership when asked', async () => {
    routeGroupAndCurrentUser();
    server.route(`${GROUP}/members/7`, (_req, res) => respondJson(res, 200, { id: 7, access_level: 40 }));

    const membership = await checkGroupMembership(client(), 'platform/salesforce', { direct: true });

    expect(membership).toMatchObject({ member: true, inherited: false, accessLevelName: 'Maintainer' });
    expect(server.requests.map((request) => request.url)).not.toContain(`${GROUP}/members/all/7`);
  });

  it('checks another user by username without asking who the token is', async () => {
    server.route(GROUP, (_req, res) => respondJson(res, 200, { id: 42, full_path: 'platform/salesforce' }));
    server.route('/api/v4/users', (_req, res) => respondJson(res, 200, [{ id: 31, username: 'grace' }]));
    server.route(`${GROUP}/members/all/31`, (_req, res) => respondJson(res, 404, {}));

    const membership = await checkGroupMembership(client(), 'platform/salesforce', { user: 'grace' });

    expect(membership).toMatchObject({ member: false, user: { id: 31, username: 'grace' } });
    expect(server.requests.map((request) => request.url)).not.toContain('/api/v4/user');
  });

  it('treats a group that does not exist as an error, not as "not a member"', async () => {
    const error = await checkGroupMembership(client(), 'platform/typo').catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).status).toBe(404);
  });

  it('passes any other member-endpoint failure through', async () => {
    routeGroupAndCurrentUser();
    server.route(`${GROUP}/members/all/7`, (_req, res) => respondJson(res, 400, { message: 'bad' }));

    await expect(checkGroupMembership(client(), 'platform/salesforce')).rejects.toMatchObject({ status: 400 });
  });
});
