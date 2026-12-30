// WordPress refuses any other method for an ability annotated readonly, and refuses GET for the rest.
// The channel and session reads aren't annotated in Agents API 0.82.
export const GET_ABILITIES: readonly string[] = [
	'agents/get-approval-mode',
	'agents/get-organization',
	'agents/list-members',
	'agents/list-agent-users',
	'agents/list-mentions',
	'datamachine/get-agent',
	'intelligence/wiki-tree',
	'intelligence/wiki-read',
];
