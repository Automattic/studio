import type { AgentClient } from '@studio/providers';

// Where the user talks to Studio from, as Studio Code and a site's agent name it: the terminal, or
// Studio's app, on the desktop or in a browser.
export const CLI_CLIENT: AgentClient = { name: 'studio-cli', label: 'WordPress Studio CLI' };
export const APP_CLIENT: AgentClient = { name: 'studio', label: 'WordPress Studio' };
