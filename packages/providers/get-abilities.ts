// WordPress refuses any other method for an ability annotated readonly, and refuses GET for the rest.
// Channel and session reads, and Data Machine's memory and skill reads, are not annotated readonly.
export const GET_ABILITIES: readonly string[] = [
	'agents/get-approval-mode',
	'agents/get-organization',
	'agents/list-members',
	'agents/list-agent-users',
	'agents/list-mentions',
	'datamachine/get-agent',
	'intelligence/wiki-tree',
	'intelligence/wiki-read',
	'datamachine/list-agent-tools',
];
