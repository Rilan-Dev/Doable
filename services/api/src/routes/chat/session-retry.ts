interface TurnProgress {
  assistantContent: string;
  hadToolCalls: boolean;
  sawToolDelta: boolean;
  assistantToolCalls: readonly unknown[];
}

/** Recreate a lost native session only before the turn could have had effects. */
export function canRetryLostSession(error: unknown, progress: TurnProgress): boolean {
  const message = error instanceof Error ? error.message : String(error);
  const lostSession = /\bSession\s+\S+\s+not found\b|\b(?:CopilotEngine|Pool) not started\b/i.test(message);
  return lostSession && !progress.assistantContent && !progress.hadToolCalls &&
    !progress.sawToolDelta && progress.assistantToolCalls.length === 0;
}
