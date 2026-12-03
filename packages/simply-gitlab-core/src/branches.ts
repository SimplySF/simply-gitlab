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

import { ConfigError } from './errors.js';
import type { GitLabClient, ProjectRef } from './gitlab-client.js';
import { stripControlOneLine } from './text.js';

// See docs/design/0015-branch-delete.md.

interface BranchPayload {
  readonly name?: string;
  readonly default?: boolean;
  readonly protected?: boolean;
  readonly commit?: { readonly id?: string };
}

/** What a branch delete would remove: the branch, and the commit it pointed at. */
export interface BranchDeletePlan {
  readonly branch: string;
  /** The tip's full SHA. With it, `branch create --ref <commit>` puts the branch back. */
  readonly commit?: string;
}

export interface BranchDeleteResult extends BranchDeletePlan {
  readonly deleted: boolean;
}

/**
 * Reads the branch to be deleted, and refuses the default branch and protected branches before
 * anything is sent: GitLab refuses both too, but without saying why.
 *
 * @throws {HttpError} 404 when the branch (or the project) can't be seen.
 * @throws {ConfigError} For the default branch or a protected one.
 */
export async function prepareBranchDelete(
  client: GitLabClient,
  project: ProjectRef,
  branch: string,
): Promise<BranchDeletePlan> {
  const payload = (await client.getBranch(project, branch)) as BranchPayload;
  const name = stripControlOneLine(payload.name ?? branch);
  if (payload.default === true) {
    throw new ConfigError(
      `${name} is the project's default branch. GitLab won't delete it; make another branch the default first.`,
    );
  }
  if (payload.protected === true) {
    throw new ConfigError(`${name} is protected. Unprotect it first if it really should go.`);
  }
  return { branch: payload.name ?? branch, commit: payload.commit?.id };
}

/** Deletes the branch `prepareBranchDelete` read. */
export async function executeBranchDelete(
  client: GitLabClient,
  project: ProjectRef,
  plan: BranchDeletePlan,
): Promise<BranchDeleteResult> {
  await client.deleteBranch(project, plan.branch);
  return { ...plan, deleted: true };
}
