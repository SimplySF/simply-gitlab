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
import { commitColumns, formatTable, type Row } from '@simplysf/simply-gitlab-core';
import { GitLabCommand, projectFlag } from '../../../shared/base-command.js';

interface Comparison {
  readonly commits?: Row[];
  readonly diffs?: readonly unknown[];
  readonly compare_timeout?: boolean;
}

export default class GitlabCommitCompare extends GitLabCommand<typeof GitlabCommitCompare> {
  public static override readonly summary = 'Compare two branches, tags, or commits.';
  public static override readonly description =
    'Lists the commits on --to that are not on --from, and counts the files they change. By ' +
    'default the comparison starts where the two refs diverge, which answers "what would merging ' +
    '--to bring in". --straight compares the two refs directly instead.\n\n' +
    'GitLab limits how much one comparison returns and says so in the payload rather than ' +
    'failing; this command says so too. Use --json for the diffs themselves.';

  public static override readonly examples = [
    '<%= config.bin %> <%= command.id %> --project group/project --from v1.2.0 --to main',
    '<%= config.bin %> <%= command.id %> --project group/project --from main --to feature --straight --json',
  ];

  public static override readonly flags = {
    ...projectFlag,
    from: Flags.string({ summary: 'Branch, tag, or SHA to compare from.', required: true }),
    to: Flags.string({ summary: 'Branch, tag, or SHA to compare to.', required: true }),
    straight: Flags.boolean({
      summary: 'Compare the two refs directly rather than from where they diverge.',
      default: false,
    }),
  };

  public async run(): Promise<unknown> {
    const comparison = (await this.gitlab().compare(this.flags.project, this.flags.from, this.flags.to, {
      straight: this.flags.straight || undefined,
    })) as Comparison;

    const commits = comparison.commits ?? [];
    if (commits.length === 0) {
      this.logSafe(`No commits on ${this.flags.to} that are not on ${this.flags.from}.`);
    } else {
      this.logSafe(formatTable(commits, commitColumns));
      this.log(`\n${commits.length} commit(s), ${comparison.diffs?.length ?? 0} file(s) changed.`);
    }
    if (comparison.compare_timeout === true) {
      this.log('GitLab stopped the comparison early, so this result is incomplete.');
    }
    return comparison;
  }
}
