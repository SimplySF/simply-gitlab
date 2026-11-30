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
import { mergeBody } from './json-input.js';

export interface ReleaseCreateInput {
  readonly tagName?: string;
  readonly name?: string;
  readonly description?: string;
  /**
   * The branch, tag, or SHA to create the tag from when `tagName` does not exist yet. GitLab
   * ignores it when the tag already exists, so a release never moves a tag.
   */
  readonly ref?: string;
  readonly milestones?: readonly string[];
  /** ISO 8601. GitLab marks a release dated in the future as "upcoming" and one in the past as historical. */
  readonly releasedAt?: string;
  readonly body?: Record<string, unknown>;
}

/**
 * The request body for `POST /projects/:id/releases`. Typed properties win over a raw `body`, as
 * they do for every other create.
 */
export function buildReleaseCreateBody(input: ReleaseCreateInput): Record<string, unknown> {
  const merged = mergeBody(input.body, {
    tag_name: input.tagName,
    name: input.name,
    description: input.description,
    ref: input.ref,
    milestones: input.milestones,
    released_at: input.releasedAt,
  });

  // Checked here so the refusal names the flag. GitLab's own 400 is `tag_name is missing`.
  if (typeof merged.tag_name !== 'string' || merged.tag_name.trim() === '') {
    throw new ConfigError('A tag name is required: pass --tag.');
  }
  return merged;
}
