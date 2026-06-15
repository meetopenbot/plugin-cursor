import {
  agentOutput,
  definePlugin,
  shouldHandleInvoke,
  type AgentInvokeEvent,
  type PluginHandlerContext,
} from '@meetopenbot/plugin-sdk';
import {
  CURSOR_API_KEY_ENV_VAR,
  resolveConfig,
} from './config.js';
import { formatCursorError } from './format.js';
import { getOrCreateCursorAgent, StaleAgentSessionError } from './session.js';
import { streamCursorPrompt } from './stream.js';

export default definePlugin({
  id: 'cursor',
  name: 'Cursor',
  description: 'Cursor coding agent — read, edit, and run code via the Cursor SDK.',
  configSchema: {
    type: 'object',
    properties: {
      apiKey: {
        type: 'string',
        description: 'Cursor API key. Falls back to CURSOR_API_KEY.',
        format: 'password',
      },
      runtime: {
        type: 'string',
        description: 'Agent runtime: local (default) or cloud.',
        enum: ['local', 'cloud'],
        default: 'local',
      },
      model: {
        type: 'string',
        description: 'Cursor model id (default: composer-2.5).',
        default: 'composer-2.5',
      },
      thinking: {
        type: 'string',
        description: 'Reasoning effort for models that support it (e.g. low, high).',
      },
      mode: {
        type: 'string',
        description: 'Conversation mode: agent (default) or plan.',
        enum: ['agent', 'plan'],
      },
      cwd: {
        type: 'string',
        description: 'Working directory for local agents.',
      },
      repoUrl: {
        type: 'string',
        description: 'Git repository URL for cloud agents.',
        format: 'url',
      },
      startingRef: {
        type: 'string',
        description: 'Git ref to clone for cloud agents (e.g. main).',
      },
      autoCreatePR: {
        type: 'boolean',
        description: 'Open a pull request when a cloud run finishes.',
        default: false,
      },
      workOnCurrentBranch: {
        type: 'boolean',
        description: 'Push cloud commits to the existing branch instead of a new one.',
        default: false,
      },
      settingSources: {
        type: 'string',
        description:
          'Comma-separated local settings layers: project,user,team,mdm,plugins,all.',
      },
      sandbox: {
        type: 'boolean',
        description: 'Enable the local agent sandbox.',
        default: false,
      },
      autoReview: {
        type: 'boolean',
        description: 'Route local tool calls through Auto-review.',
        default: false,
      },
    },
  },
  factory: (context) => (builder) => {
    builder.on('agent:invoke', async function* (
      event: AgentInvokeEvent,
      handlerCtx: PluginHandlerContext,
    ) {
      if (!shouldHandleInvoke(event, context.agentId)) return;

      const threadId = event.meta?.threadId ?? handlerCtx.state.threadId;
      const prompt = (event.data.content ?? '').trim();

      if (!prompt) {
        yield agentOutput({
          agentId: context.agentId,
          content:
            'Send a message to run Cursor in this workspace — for example, "Summarize this repo" or "Fix the failing test in src/foo.test.ts".',
          threadId,
        });
        return;
      }

      const channelCwd = handlerCtx.state.channelDetails?.cwd;
      const config = resolveConfig(context, channelCwd);

      if (!config.apiKey) {
        yield agentOutput({
          agentId: context.agentId,
          content: `Set a Cursor API key in plugin config (\`apiKey\`) or the \`${CURSOR_API_KEY_ENV_VAR}\` environment variable. Get a key from https://cursor.com/dashboard/api`,
          threadId,
        });
        return;
      }

      if (config.runtime === 'local' && !config.cwd && !channelCwd) {
        yield agentOutput({
          agentId: context.agentId,
          content:
            'Local Cursor agents need a working directory. Set `cwd` in plugin config or configure a channel `cwd`.',
          threadId,
        });
        return;
      }

      try {
        let agentHandle = await getOrCreateCursorAgent({
          config,
          state: handlerCtx.state,
          storage: context.storage,
        });

        try {
          for await (const chunk of streamCursorPrompt(
            agentHandle.agent,
            prompt,
            config,
            agentHandle.wasResumed,
          )) {
            yield agentOutput({
              agentId: context.agentId,
              content: chunk,
              threadId,
            });
          }
        } catch (streamErr) {
          if (streamErr instanceof StaleAgentSessionError) {
            console.warn(
              `[cursor-plugin] Detected stale resumed agent. Re-creating a fresh agent session...`,
            );
            agentHandle = await getOrCreateCursorAgent({
              config,
              state: handlerCtx.state,
              storage: context.storage,
              forceNew: true,
            });
            for await (const chunk of streamCursorPrompt(
              agentHandle.agent,
              prompt,
              config,
              agentHandle.wasResumed,
            )) {
              yield agentOutput({
                agentId: context.agentId,
                content: chunk,
                threadId,
              });
            }
          } else {
            throw streamErr;
          }
        }
      } catch (error) {
        yield agentOutput({
          agentId: context.agentId,
          content: `**Cursor error:** ${formatCursorError(error)}`,
          threadId,
        });
      }
    });
  },
});
