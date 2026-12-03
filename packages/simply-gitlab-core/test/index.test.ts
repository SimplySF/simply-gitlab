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

import { describe, expect, it } from 'vitest';
import * as api from '../src/index.js';

/**
 * Pins down this package's public API surface. Types are erased at runtime and so can't be
 * checked here — TypeScript's own compilation of the barrel is what catches a type export being
 * removed or renamed. This test guards the *value* exports (functions, classes, constants) that
 * survive to runtime.
 *
 * Updating this list is expected when the API deliberately grows. A test failure from a removed
 * or renamed key is the signal to treat the change as breaking (see `src/index.ts`'s header).
 */
describe('@simplysf/simply-gitlab-core', () => {
  it('exports the expected set of runtime values', () => {
    expect(Object.keys(api).sort()).toStrictEqual(
      [
        // configuration, transport, client, errors
        'AuthError',
        'CliError',
        'ConfigError',
        'DEFAULT_URL',
        'GitLabClient',
        'HttpError',
        'HttpTransport',
        'MAYBE_APPLIED_HINT',
        'NetworkError',
        'TOKEN_ENV',
        'TOKEN_KIND_ENV',
        'URL_ENV',
        'buildAuthHeaders',
        'loadEnvFile',
        // environment variable names and their deprecated spellings
        'CONNECTION_ENV',
        'LEGACY_ENV',
        'deprecatedEnvInUse',
        'deprecatedEnvWarning',
        'envValue',
        'parseEnvFile',
        'resolveGitLabConfig',
        'stripControl',
        'stripControlOneLine',
        // safety
        'READ_ONLY_ENV',
        'SECRET_ENV',
        'assertWritesAllowed',
        'collectSecrets',
        'isReadOnly',
        'redactSecrets',
        'sanitiseDeep',
        'secretValues',
        // shared input handling and rendering
        'assertNotEmpty',
        'branchColumns',
        'commentColumns',
        'commitColumns',
        'environmentColumns',
        'formatKeyValue',
        'formatTable',
        'jobColumns',
        'mergeBody',
        'mergeRequestColumns',
        'parseBodyInput',
        'projectColumns',
        'readTextFile',
        'releaseColumns',
        'tagColumns',
        'variableColumns',
        // configuration baselines (0007)
        'DEFAULT_CONCURRENCY',
        'EXPORTABLE_SECTIONS',
        'LIST_SECTIONS',
        'OBJECT_SECTIONS',
        'applyFailures',
        'applyPlan',
        'applyTarget',
        'effectiveGroup',
        'effectiveProject',
        'entryKey',
        'entryLabel',
        'exportConfig',
        'exportProject',
        'failures',
        'hasChanges',
        'hasDrift',
        'loadBaselineConfig',
        'mapPool',
        'matchesExclude',
        'mergeGroupDesired',
        'mergeProjectDesired',
        'normalizeSection',
        'planGroup',
        'planProject',
        'planRun',
        'planToJson',
        'renderApply',
        'renderPlan',
        'resolveTargets',
        'summarise',
        'validateBaselineConfig',
        // operations
        'ADVANCED_SCOPES',
        'BASIC_SCOPES',
        'HIDDEN',
        'assertIid',
        'assertSkipTrainAllowed',
        'buildCommitBody',
        'buildFileWrite',
        'buildMergeBody',
        'buildMergeRequestCreateBody',
        'buildMergeRequestUpdateBody',
        'accessLevelName',
        'buildProjectCreateBody',
        'buildReleaseCreateBody',
        'commentLocation',
        'commentType',
        'decodeFileContent',
        'keepComment',
        'describeMergeOutcome',
        'executeBranchDelete',
        'executeMerge',
        'maskVariables',
        'mergeRequestUrl',
        'prepareBranchDelete',
        'prepareMerge',
        'needsAdvancedSearch',
        'parseActionsInput',
        'parseCommitActions',
        'prepareProjectCreate',
        'resolveGroupId',
        'resolveNamespaceId',
        'resolveProjectId',
        'checkGroupMembership',
        'resolveUserId',
        'searchColumns',
        'tailLog',
      ].sort(),
    );
  });
});
