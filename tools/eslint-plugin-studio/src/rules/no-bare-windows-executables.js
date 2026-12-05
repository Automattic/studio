const launchers = new Set( [
	'execFile',
	'execFileSync',
	'execFileAsync',
	'spawn',
	'spawnSync',
	'readCommand',
] );
const windowsTool = /^(attrib|cmd|explorer|rundll32|reg|powershell|taskkill)(\.exe)?$/i;

export default {
	meta: {
		type: 'problem',
		schema: [],
		messages: {
			absolutePath:
				'Use getWindowsSystemExecutable() to launch Windows system tools by absolute path.',
		},
	},
	create( context ) {
		return {
			CallExpression( node ) {
				const name =
					node.callee.type === 'Identifier' ? node.callee.name : node.callee.property?.name;
				const command = node.arguments[ 0 ];
				if (
					launchers.has( name ) &&
					command?.type === 'Literal' &&
					typeof command.value === 'string' &&
					windowsTool.test( command.value )
				) {
					context.report( { node: command, messageId: 'absolutePath' } );
				}
			},
		};
	},
};
