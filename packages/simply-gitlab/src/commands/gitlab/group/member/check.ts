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
import { checkGroupMembership, formatKeyValue } from '@simplysf/simply-gitlab-core';
import { GitLabCommand } from '../../../../shared/base-command.js';

export default class GitlabGroupMemberCheck extends GitLabCommand<typeof GitlabGroupMemberCheck> {
  public static override readonly summary = 'Check whether a user is a member of a group.';
  public static override readonly description =
    'Checks the user named by --user, or the user the token belongs to when it is omitted. ' +
    'Membership inherited from a parent group counts, unless you pass --direct. A membership counts ' +
    'only when it is active: one still awaiting approval is reported, but is not a membership.\n\n' +
    'Not being a member is an answer, not a failure: the command exits 0 and says so. With --json, ' +
    'read "member". A non-zero exit means the question could not be answered, for example because ' +
    'the group does not exist or the token was refused.';

  public static override readonly examples = [
    '<%= config.bin %> <%= command.id %> --group platform/salesforce',
    '<%= config.bin %> <%= command.id %> --group platform/salesforce --user grace --json',
    '<%= config.bin %> <%= command.id %> --group 42 --user 31 --direct',
  ];

  public static override readonly flags = {
    group: Flags.string({ summary: 'Group id, or its full path such as parent/child.', required: true }),
    user: Flags.string({
      summary: 'Username or numeric user id. Defaults to the user the token belongs to.',
    }),
    direct: Flags.boolean({
      summary: 'Count only membership granted on the group itself, not inherited from a parent.',
      default: false,
    }),
  };

  public async run(): Promise<unknown> {
    const membership = await checkGroupMembership(this.gitlab(), this.flags.group, {
      user: this.flags.user,
      direct: this.flags.direct || undefined,
    });

    const who = membership.user.username ?? `user ${membership.user.id}`;
    const level =
      membership.accessLevelName === undefined
        ? undefined
        : `${membership.accessLevelName} (${String(membership.accessLevel)})`;

    this.logSafe(
      formatKeyValue([
        ['Group', membership.group],
        ['User', who],
        ['Member', membership.member ? 'yes' : 'no'],
        ['Access level', level],
        ['State', membership.state === undefined || membership.state === 'active' ? undefined : membership.state],
        ['Counted', membership.inherited ? 'direct and inherited membership' : 'direct membership only'],
      ]),
    );
    return membership;
  }
}
