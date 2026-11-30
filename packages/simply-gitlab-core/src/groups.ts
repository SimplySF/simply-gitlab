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

import { ConfigError, HttpError } from './errors.js';
import type { GitLabClient, ProjectRef } from './gitlab-client.js';

/** GitLab's role names by access level. Planner and Minimal access exist only on newer instances. */
const ACCESS_LEVEL_NAMES: Readonly<Record<number, string>> = {
  0: 'No access',
  5: 'Minimal access',
  10: 'Guest',
  15: 'Planner',
  20: 'Reporter',
  30: 'Developer',
  40: 'Maintainer',
  50: 'Owner',
};

/** The role name for an access level, or `Level <n>` for one this table doesn't know. */
export function accessLevelName(level: number): string {
  return ACCESS_LEVEL_NAMES[level] ?? `Level ${level}`;
}

/** A user named by username or numeric id, as a command or tool receives it. */
export type UserRef = string | number;

function numericUserId(ref: UserRef): number | undefined {
  if (typeof ref === 'number') return Number.isInteger(ref) && ref > 0 ? ref : undefined;
  const text = ref.trim();
  return /^\d+$/.test(text) ? Number(text) : undefined;
}

/**
 * The numeric id GitLab's member endpoints need. A username is looked up, and one that matches no
 * user is a `ConfigError` naming it: left to the member endpoint, it would read as "not a member".
 */
export async function resolveUserId(client: GitLabClient, user: UserRef): Promise<number> {
  const direct = numericUserId(user);
  if (direct !== undefined) return direct;

  const found = (await client.findUserByUsername(String(user))) as { id?: unknown } | undefined;
  if (typeof found?.id !== 'number') {
    throw new ConfigError(`No GitLab user has the username "${String(user).trim()}".`);
  }
  return found.id;
}

export interface CheckGroupMembershipOptions {
  /** Whose membership to check. Defaults to the user the token belongs to. */
  readonly user?: UserRef;
  /** Count only membership granted on the group itself, not membership inherited from a parent. */
  readonly direct?: boolean;
}

export interface GroupMembership {
  /** The group's full path, as GitLab reports it. */
  readonly group: string;
  readonly user: { readonly id: number; readonly username?: string };
  readonly member: boolean;
  readonly accessLevel?: number;
  readonly accessLevelName?: string;
  /** GitLab's membership state, e.g. `active` or `awaiting`, when there is a membership. */
  readonly state?: string;
  /** Whether membership inherited from a parent group was counted. */
  readonly inherited: boolean;
}

interface MemberPayload {
  readonly id?: number;
  readonly username?: string;
  readonly access_level?: number;
  readonly state?: string;
  readonly membership_state?: string;
}

/**
 * Whether a user belongs to a group, decided the same way for every caller: a membership counts
 * when its access level is above 0 and its state is `active` (or not reported). A 404 from the
 * member endpoint means "not a member"; the group is read first, so a group that doesn't exist is
 * an error rather than a "no". See docs/design/0014-user-and-group-membership.md.
 */
export async function checkGroupMembership(
  client: GitLabClient,
  group: ProjectRef,
  options: CheckGroupMembershipOptions = {},
): Promise<GroupMembership> {
  const groupPayload = (await client.getGroup(group)) as { full_path?: string };
  const groupPath = groupPayload.full_path ?? String(group);
  const inherited = options.direct !== true;

  let user: { id: number; username?: string };
  if (options.user === undefined) {
    const current = (await client.getCurrentUser()) as { id?: unknown; username?: string };
    if (typeof current.id !== 'number') {
      throw new ConfigError('GitLab did not report an id for the authenticated user.');
    }
    user = { id: current.id, username: current.username };
  } else {
    const id = await resolveUserId(client, options.user);
    user = { id, username: numericUserId(options.user) === undefined ? String(options.user).trim() : undefined };
  }

  let payload: MemberPayload;
  try {
    payload = (await client.getGroupMember(group, user.id, { direct: !inherited })) as MemberPayload;
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) {
      return { group: groupPath, user, member: false, inherited };
    }
    throw error;
  }

  const accessLevel = typeof payload.access_level === 'number' ? payload.access_level : undefined;
  // GitLab reports `state` on members and `membership_state` on some versions' `members/all`.
  const state = payload.membership_state ?? payload.state;
  return {
    group: groupPath,
    user: { id: user.id, username: payload.username ?? user.username },
    member: accessLevel !== undefined && accessLevel > 0 && (state === undefined || state === 'active'),
    accessLevel,
    accessLevelName: accessLevel === undefined ? undefined : accessLevelName(accessLevel),
    state,
    inherited,
  };
}
