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

interface Release {
  readonly tag_name?: string;
  readonly name?: string;
  readonly description?: string;
  readonly released_at?: string;
  readonly upcoming_release?: boolean;
  readonly author?: { readonly username?: string };
  readonly commit?: { readonly id?: string };
  readonly _links?: { readonly self?: string };
}

export default class GitlabReleaseView extends GitLabCommand<typeof GitlabReleaseView> {
  public static override readonly summary = 'Show one release.';
  public static override readonly description =
    'Looks the release up by its tag. A tag that has no release fails with status 404, as does a ' +
    'project the token cannot see. Use --json for asset links and milestones.';

  public static override readonly examples = [
    '<%= config.bin %> <%= command.id %> --project group/project --tag v1.2.0',
    '<%= config.bin %> <%= command.id %> --project group/project --tag v1.2.0 --json',
  ];

  public static override readonly flags = {
    ...projectFlag,
    tag: Flags.string({ summary: 'Tag the release is attached to.', required: true }),
  };

  public async run(): Promise<unknown> {
    const release = (await this.gitlab().getRelease(this.flags.project, this.flags.tag)) as Release;
    const released =
      release.upcoming_release === true ? `${release.released_at ?? '?'} (upcoming)` : release.released_at;

    this.logSafe(
      formatKeyValue([
        ['Release', release.name],
        ['Tag', release.tag_name ?? this.flags.tag],
        ['Commit', release.commit?.id],
        ['Author', release.author?.username],
        ['Released', released],
        // eslint-disable-next-line no-underscore-dangle -- GitLab's field name
        ['URL', release._links?.self],
      ]),
    );
    if (typeof release.description === 'string' && release.description.trim() !== '') {
      this.log('');
      this.logSafe(release.description.trimEnd());
    }
    return release;
  }
}
