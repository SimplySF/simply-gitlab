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

import { Flags } from '@oclif/core';
import { CliError, executeBranchDelete, formatKeyValue, prepareBranchDelete } from '@simplysf/simply-gitlab-core';
import { GitLabCommand, projectFlag, writeFlags } from '../../../shared/base-command.js';

export default class GitlabBranchDelete extends GitLabCommand<typeof GitlabBranchDelete> {
  public static override isWrite = true;

  public static override readonly summary = 'Delete a branch.';
  public static override readonly description =
    'Only someone who knows where a deleted branch pointed can put it back, so this refuses to send ' +
    'anything without --confirm. Without it, it prints the branch and its tip commit and exits 1. ' +
    'The default branch and protected branches are refused before anything is sent.\n\n' +
    'The output names the tip commit and the branch create command that recreates the branch.';

  public static override readonly examples = [
    '<%= config.bin %> <%= command.id %> --project group/project --branch feature/done --confirm',
    '<%= config.bin %> <%= command.id %> --project group/project --branch feature/done --dry-run',
  ];

  public static override readonly flags = {
    ...projectFlag,
    ...writeFlags,
    branch: Flags.string({ summary: 'Exact name of the branch to delete.', required: true }),
    confirm: Flags.boolean({ summary: 'Send the delete. Without it, nothing is sent.', default: false }),
  };

  public async run(): Promise<unknown> {
    const client = this.gitlab();
    const plan = await prepareBranchDelete(client, this.flags.project, this.flags.branch);

    if (this.flags['dry-run'] || !this.flags.confirm) {
      this.log(`${this.flags['dry-run'] ? 'Dry run' : 'Not confirmed'} — not sent. Would delete:`);
      this.logSafe(
        formatKeyValue([
          ['Branch', plan.branch],
          ['Commit', plan.commit],
        ]),
      );
      if (this.flags['dry-run']) return { ...plan, deleted: false };
      throw new CliError(
        'Deleting a branch cannot be undone. Pass --confirm to send it, or --dry-run to only preview.',
      );
    }

    const result = await executeBranchDelete(client, this.flags.project, plan);
    this.logSafe(
      formatKeyValue([
        ['Deleted', result.branch],
        ['Commit', result.commit],
        [
          'Recreate',
          result.commit
            ? `${this.config.bin} gitlab branch create --branch ${result.branch} --ref ${result.commit}`
            : undefined,
        ],
      ]),
    );
    return result;
  }
}
