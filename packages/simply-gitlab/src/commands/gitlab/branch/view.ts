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
import { formatKeyValue } from '@simplysf/simply-gitlab-core';
import { GitLabCommand, projectFlag } from '../../../shared/base-command.js';

interface Branch {
  readonly name?: string;
  readonly default?: boolean;
  readonly protected?: boolean;
  readonly merged?: boolean;
  readonly web_url?: string;
  readonly commit?: {
    readonly id?: string;
    readonly title?: string;
    readonly author_name?: string;
    readonly committed_date?: string;
  };
}

export default class GitlabBranchView extends GitLabCommand<typeof GitlabBranchView> {
  public static override readonly summary = 'Show one branch.';
  public static override readonly description =
    'Looks the branch up by its exact name, unlike branch list --search, which matches any part of ' +
    'a name. A branch that does not exist fails with status 404. So does a project the token cannot ' +
    'see, so a 404 alone does not prove the branch is missing.';

  public static override readonly examples = [
    '<%= config.bin %> <%= command.id %> --project group/project --branch main',
    '<%= config.bin %> <%= command.id %> --project group/project --branch release/1.2 --json',
  ];

  public static override readonly flags = {
    ...projectFlag,
    branch: Flags.string({ summary: 'Exact branch name.', required: true }),
  };

  public async run(): Promise<unknown> {
    const branch = (await this.gitlab().getBranch(this.flags.project, this.flags.branch)) as Branch;

    const traits = [
      branch.default === true ? 'default' : undefined,
      branch.protected === true ? 'protected' : undefined,
      branch.merged === true ? 'merged' : undefined,
    ].filter((trait) => trait !== undefined);

    this.logSafe(
      formatKeyValue([
        ['Branch', branch.name ?? this.flags.branch],
        ['Traits', traits.length === 0 ? undefined : traits.join(', ')],
        ['Commit', branch.commit?.id],
        ['Title', branch.commit?.title],
        ['Author', branch.commit?.author_name],
        ['Date', branch.commit?.committed_date],
        ['URL', branch.web_url],
      ]),
    );
    return branch;
  }
}
