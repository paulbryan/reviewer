import { createLibrary, defineComponent } from '@openuidev/lang-core';
import { z } from 'zod';

/** Buttons the agent can offer under a chat message. Shared by the server (prompt) and the UI (renderer). */
export const buttonProps = z.object({
  label: z.string().describe('Button text, e.g. "Review PR #12" or "Run the tests"'),
  kind: z.enum(['pr', 'send']).describe('pr: Review/Merge controls for a GitHub PR (needs repo and number; label is ignored); send: send `message` to you as if the user typed it'),
  repo: z.string().optional().describe('owner/repo, for pr'),
  number: z.number().optional().describe('PR number, for pr'),
  message: z.string().optional().describe('Chat message to send, for send'),
});
export const actionsProps = z.object({ buttons: z.array(buttonProps) });
export type ButtonProps = z.infer<typeof buttonProps>;

const Button = defineComponent({ name: 'Button', description: 'One action button', props: buttonProps, component: null });
const Actions = defineComponent({ name: 'Actions', description: 'A row of action buttons shown under your message', props: actionsProps, component: null });
export const actionNames = { Actions, Button };
export const actionsLibrary = createLibrary({ components: [Actions, Button], root: 'Actions' });

export const actionsPrompt = actionsLibrary.prompt({
  preamble: 'You may end a chat message with clickable action buttons for the user.',
  inlineMode: true,
  additionalRules: [
    'Only offer buttons when a click is a likely next step (e.g. you mention a GitHub PR, or you suggest an obvious follow-up). Never offer them just to decorate a message.',
    'A send button\'s message must be complete, self-contained and about the current repo or PR; never end it mid-sentence or ask for access to other tools. If you cannot write such a message, offer no send button.',
    'Put the prose first and the single openui-lang code block last.',
  ],
  examples: ['root = Actions([Button("", "pr", "acme/app", 12), Button("Run the tests", "send", null, null, "run the tests and report")])'],
});
