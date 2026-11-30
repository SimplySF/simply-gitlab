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

import { formatKeyValue } from '@simplysf/simply-gitlab-core';
import { GitLabCommand } from '../../../shared/base-command.js';

interface User {
  readonly id?: number;
  readonly username?: string;
  readonly name?: string;
  readonly state?: string;
  readonly is_admin?: boolean;
  readonly web_url?: string;
}

export default class GitlabUserView extends GitLabCommand<typeof GitlabUserView> {
  public static override readonly summary = 'Show the user the configured token belongs to.';
  public static override readonly description =
    'The quickest check that a token works and belongs to who you think: a token that is wrong, ' +
    'expired, or revoked fails with exit code 3. A CI job token cannot read this endpoint, so it ' +
    'fails too. Use --json for the full payload.';

  public static override readonly examples = [
    '<%= config.bin %> <%= command.id %>',
    '<%= config.bin %> <%= command.id %> --json',
  ];

  public async run(): Promise<unknown> {
    const user = (await this.gitlab().getCurrentUser()) as User;

    this.logSafe(
      formatKeyValue([
        ['User', user.username],
        ['Name', user.name],
        ['ID', user.id],
        ['State', user.state],
        ['Admin', user.is_admin === true ? 'yes' : undefined],
        ['URL', user.web_url],
      ]),
    );
    return user;
  }
}
