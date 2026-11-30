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
import { buildReleaseCreateBody, formatKeyValue, parseBodyInput } from '@simplysf/simply-gitlab-core';
import { GitLabCommand, projectFlag, writeFlags } from '../../../shared/base-command.js';

interface CreatedRelease {
  readonly tag_name?: string;
  readonly name?: string;
  readonly commit?: { readonly id?: string };
  readonly _links?: { readonly self?: string };
}

export default class GitlabReleaseCreate extends GitLabCommand<typeof GitlabReleaseCreate> {
  public static override isWrite = true;

  public static override readonly summary = 'Create a release.';
  public static override readonly description =
    'Attaches a release to --tag. When the tag does not exist yet, pass --ref and GitLab creates ' +
    'the tag there first. When the tag exists, --ref is ignored, so this never moves a tag. A tag ' +
    'carries at most one release, and a second create for it is refused with status 409.\n\n' +
    '--body or --body-file supplies raw JSON for anything the flags do not cover, such as asset ' +
    'links. Use --dry-run to see exactly what would be sent.';

  public static override readonly examples = [
    '<%= config.bin %> <%= command.id %> --project group/project --tag v1.2.0 --name 1.2.0 --description "Bug fixes."',
    '<%= config.bin %> <%= command.id %> --project group/project --tag v1.3.0 --ref main --dry-run',
  ];

  public static override readonly flags = {
    ...projectFlag,
    ...writeFlags,
    tag: Flags.string({ summary: 'Tag to attach the release to.' }),
    name: Flags.string({ summary: 'Release title. GitLab uses the tag name when it is omitted.' }),
    description: Flags.string({ summary: 'Release notes, as Markdown.' }),
    ref: Flags.string({ summary: 'Branch, tag, or SHA to create the tag from, when it does not exist yet.' }),
    milestone: Flags.string({ summary: 'Milestone title to associate. Repeatable.', multiple: true }),
    'released-at': Flags.string({ summary: 'Release date, as ISO 8601. Defaults to now.' }),
    body: Flags.string({ summary: 'Raw JSON request body.', exclusive: ['body-file'] }),
    'body-file': Flags.string({ summary: 'Path to a file holding the raw JSON request body.' }),
  };

  public async run(): Promise<unknown> {
    const request = buildReleaseCreateBody({
      tagName: this.flags.tag,
      name: this.flags.name,
      description: this.flags.description,
      ref: this.flags.ref,
      milestones: this.flags.milestone,
      releasedAt: this.flags['released-at'],
      body: parseBodyInput(this.flags.body, this.flags['body-file']),
    });

    if (this.flags['dry-run']) {
      this.log('Dry run — not sent. Request body:');
      this.logSafe(JSON.stringify(request, null, 2));
      return request;
    }

    const created = (await this.gitlab().createRelease(this.flags.project, request)) as CreatedRelease;
    this.logSafe(
      formatKeyValue([
        ['Created', created.name ?? created.tag_name],
        ['Tag', created.tag_name],
        ['Commit', created.commit?.id],
        // eslint-disable-next-line no-underscore-dangle -- GitLab's field name
        ['URL', created._links?.self],
      ]),
    );
    return created;
  }
}
