import type { ModelSelection, SettingSource } from '@cursor/sdk';
import type { PluginContext } from '@meetopenbot/plugin-sdk';

export type CursorRuntime = 'local' | 'cloud';
export type CursorMode = 'agent' | 'plan';

export interface CursorPluginConfig {
  apiKey?: string;
  runtime: CursorRuntime;
  model: string;
  thinking?: string;
  mode?: CursorMode;
  cwd?: string;
  repoUrl?: string;
  startingRef?: string;
  autoCreatePR?: boolean;
  workOnCurrentBranch?: boolean;
  settingSources?: SettingSource[];
  sandbox?: boolean;
  autoReview?: boolean;
}

const RUNTIMES = new Set<CursorRuntime>(['local', 'cloud']);
const MODES = new Set<CursorMode>(['agent', 'plan']);
const SETTING_SOURCES = new Set<SettingSource>([
  'project',
  'user',
  'team',
  'mdm',
  'plugins',
  'all',
]);

export const CURSOR_API_KEY_ENV_VAR = 'CURSOR_API_KEY';

export const resolveConfig = (
  context: PluginContext,
  channelCwd?: string,
): CursorPluginConfig => {
  const config = context.config as Partial<CursorPluginConfig> & {
    settingSources?: string;
  };

  const runtime =
    config.runtime && RUNTIMES.has(config.runtime) ? config.runtime : 'local';
  const mode = config.mode && MODES.has(config.mode) ? config.mode : undefined;

  const settingSources = config.settingSources
    ?.split(',')
    .map((source) => source.trim())
    .filter((source): source is SettingSource =>
      SETTING_SOURCES.has(source as SettingSource),
    );

  return {
    apiKey:
      (typeof config.apiKey === 'string' && config.apiKey.trim()) ||
      process.env[CURSOR_API_KEY_ENV_VAR],
    runtime,
    model: (typeof config.model === 'string' && config.model.trim()) || 'composer-2.5',
    thinking:
      typeof config.thinking === 'string' && config.thinking.trim()
        ? config.thinking.trim()
        : undefined,
    mode,
    cwd: channelCwd || config.cwd,
    repoUrl: config.repoUrl?.trim() || undefined,
    startingRef: config.startingRef?.trim() || undefined,
    autoCreatePR: config.autoCreatePR === true,
    workOnCurrentBranch: config.workOnCurrentBranch === true,
    settingSources: settingSources?.length ? settingSources : undefined,
    sandbox: config.sandbox === true,
    autoReview: config.autoReview === true,
  };
};

export const buildModelSelection = (config: CursorPluginConfig): ModelSelection => ({
  id: config.model,
  ...(config.thinking
    ? { params: [{ id: 'thinking', value: config.thinking }] }
    : {}),
});
