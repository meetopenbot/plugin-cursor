import type { CursorMode, CursorPluginConfig } from './config.js';
import { buildModelSelection } from './config.js';
import type { SDKAgent } from '@cursor/sdk';
import { createStreamState, formatCursorEvent } from './format.js';
import { StaleAgentSessionError } from './session.js';

/** Bridge Cursor SDK run events into an async generator of output chunks. */
export async function* streamCursorPrompt(
  agent: SDKAgent,
  prompt: string,
  config: CursorPluginConfig,
  wasResumed?: boolean,
): AsyncGenerator<string> {
  const state = createStreamState();
  const pending: string[] = [];
  let wake: (() => void) | undefined;
  let finished = false;
  let error: Error | undefined;

  const wakeUp = () => {
    wake?.();
    wake = undefined;
  };

  const run = await agent.send(prompt, {
    ...(config.mode ? { mode: config.mode as CursorMode } : {}),
    model: buildModelSelection(config),
  });

  const streamTask = (async () => {
    try {
      for await (const event of run.stream()) {
        const chunk = formatCursorEvent(event, state, config);
        if (chunk) {
          pending.push(chunk);
          wakeUp();
        }
      }

      const result = await run.wait();

      const finalText = (result.result ?? state.assistantText).trim();
      if (finalText) {
        pending.push(finalText);
      }

      if (result.status === 'error') {
        if (wasResumed && (result.durationMs ?? 0) < 2000) {
          throw new StaleAgentSessionError('Resumed Cursor agent session is stale or expired.');
        }
        const details = JSON.stringify(result);
        pending.push(`**Cursor error:** Run finished with error status. Details: \`${details}\``);
      } else if (result.status === 'cancelled') {
        pending.push('**Cursor:** Run cancelled.');
      }

      if (result.git?.branches?.length) {
        const branches = result.git.branches
          .map((branch) => {
            const parts = [branch.branch, branch.prUrl].filter(Boolean);
            return parts.join(' — ');
          })
          .filter(Boolean);
        if (branches.length) {
          pending.push(`Git: ${branches.join('; ')}`);
        }
      }
    } catch (err) {
      error = err instanceof Error ? err : new Error(String(err));
    } finally {
      finished = true;
      wakeUp();
    }
  })();

  try {
    while (!finished || pending.length > 0) {
      if (pending.length === 0) {
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
        continue;
      }
      yield pending.shift()!;
    }
    await streamTask;
    if (error) throw error;
  } finally {
    // no-op: keep the Cursor agent alive for follow-ups
  }
}
