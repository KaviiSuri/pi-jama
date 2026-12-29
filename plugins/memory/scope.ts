// Existing project keys are bare workspace IDs. Keep the tool's "project" scope
// and ledger layout, with a distinct namespace for optional Bots workspaces.
export const botScope = (workspace: string) => `bot:${workspace}`;
export const isBot = (scope: string) => scope.startsWith("bot:");
export const botRoute = (file: string) => /^Projects\/bot:([\w-]+)\.md$/.exec(file)?.[1];
