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
import { executeBranchDelete, prepareBranchDelete } from '../src/branches.js';
import { ConfigError } from '../src/errors.js';
import { GitLabClient } from '../src/gitlab-client.js';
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

const PATH = '/api/v4/projects/1/repository/branches/branch-sync%2Fuat';

function branch(payload: Record<string, unknown>): void {
  server.route(PATH, (req, res) => {
    if (req.method === 'DELETE') {
      res.writeHead(204);
      res.end();
      return;
    }
    respondJson(res, 200, { name: 'branch-sync/uat', commit: { id: 'a'.repeat(40) }, ...payload });
  });
}

describe('prepareBranchDelete', () => {
  it("reads the tip's full SHA, so the branch can be put back", async () => {
    branch({});

    await expect(prepareBranchDelete(client(), 1, 'branch-sync/uat')).resolves.toEqual({
      branch: 'branch-sync/uat',
      commit: 'a'.repeat(40),
    });
    expect(server.requests.map((request) => request.method)).toEqual(['GET']);
  });

  it('refuses the default branch before sending a DELETE', async () => {
    branch({ default: true });

    await expect(prepareBranchDelete(client(), 1, 'branch-sync/uat')).rejects.toThrow(ConfigError);
    await expect(prepareBranchDelete(client(), 1, 'branch-sync/uat')).rejects.toThrow(/default branch/);
    expect(server.requests.every((request) => request.method === 'GET')).toBe(true);
  });

  it('refuses a protected branch before sending a DELETE', async () => {
    branch({ protected: true });

    await expect(prepareBranchDelete(client(), 1, 'branch-sync/uat')).rejects.toThrow(/is protected/);
    expect(server.requests.every((request) => request.method === 'GET')).toBe(true);
  });
});

describe('executeBranchDelete', () => {
  it('sends exactly one DELETE and reports the tip it removed', async () => {
    branch({});

    await expect(
      executeBranchDelete(client(), 1, { branch: 'branch-sync/uat', commit: 'a'.repeat(40) }),
    ).resolves.toEqual({ branch: 'branch-sync/uat', commit: 'a'.repeat(40), deleted: true });
    expect(server.requests.map((request) => request.method)).toEqual(['DELETE']);
  });
});
