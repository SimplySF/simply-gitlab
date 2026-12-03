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
import { respondJson, startTestServer, type TestServer } from '@simplysf/simply-gitlab-core/testing';
import GitlabBranchDelete from '../../../src/commands/gitlab/branch/delete.js';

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

describe('gitlab branch delete', () => {
  const SHA = 'b'.repeat(40);
  const PATH = '/api/v4/projects/group%2Fproject/repository/branches/feature%2Fdone';

  beforeEach(() => {
    server.route(PATH, (req, res) => {
      if (req.method === 'DELETE') {
        res.writeHead(204);
        res.end();
        return;
      }
      respondJson(res, 200, { name: 'feature/done', commit: { id: SHA } });
    });
  });

  it('reads the branch but deletes nothing without --confirm, and says how to send it', async () => {
    await expect(GitlabBranchDelete.run(argv('--branch', 'feature/done'))).rejects.toThrow(/Pass --confirm/);
    expect(server.requests.map((request) => request.method)).toEqual(['GET']);
  });

  it('returns the plan under --dry-run without deleting', async () => {
    const plan = await GitlabBranchDelete.run(argv('--branch', 'feature/done', '--dry-run'));

    expect(plan).toStrictEqual({ branch: 'feature/done', commit: SHA, deleted: false });
    expect(server.requests.map((request) => request.method)).toEqual(['GET']);
  });

  it('deletes with --confirm and reports the tip it removed', async () => {
    const result = await GitlabBranchDelete.run(argv('--branch', 'feature/done', '--confirm'));

    expect(result).toStrictEqual({ branch: 'feature/done', commit: SHA, deleted: true });
    expect(server.requests.map((request) => request.method)).toEqual(['GET', 'DELETE']);
  });
});
