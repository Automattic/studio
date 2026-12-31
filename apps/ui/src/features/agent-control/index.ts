import { useAgentUiControl } from './use-agent-ui-control';

// Lets the agent drive this window, for the hosts whose agent can.
export function AgentUiControl() {
	useAgentUiControl();
	return null;
}
