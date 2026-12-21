const timestamp = '2026-12-12T13:39:34.000Z';
const task = {
	kind: 'task',
	id: 'task-1',
	contextId: 'thread/1',
	status: { state: 'completed', timestamp },
	metadata: {
		title: '<studio-context>details</studio-context> Update the home page',
		source: 'slack',
		messageCount: 2,
	},
};
const history = [
	{
		kind: 'message',
		messageId: 'm1',
		role: 'user',
		parts: [
			{ kind: 'text', text: '\n<studio-context>details</studio-context> ' },
			{ kind: 'text', text: 'Update the home page' },
		],
		metadata: { author: 'Jamie', createdAt: timestamp },
	},
	{
		kind: 'message',
		messageId: 'm2',
		role: 'agent',
		parts: [ { kind: 'text', text: 'Updated.' } ],
	},
];
const olderTask = {
	kind: 'task',
	id: 'task-2',
	contextId: 'thread/2',
	status: { state: 'completed' },
	metadata: { title: 'Older chat', source: null, messageCount: null },
};
const conversation = { id: 'thread/1', title: 'Update the home page', source: 'Slack' };

export const conversationCases = [
	{
		name: 'maps a single page of tasks to chat summaries',
		params: { pageSize: 50 },
		reply: {
			result: { tasks: [ task, olderTask ], nextPageToken: 'opaque', pageSize: 50, totalSize: 51 },
		},
		expected: [
			{ ...conversation, messageCount: 2, createdAt: timestamp, updatedAt: timestamp },
			{
				id: 'thread/2',
				title: 'Older chat',
				createdAt: '1970-01-01T00:00:00.000Z',
				updatedAt: '1970-01-01T00:00:00.000Z',
			},
		],
	},
	{
		name: 'maps one chat and cleans its history',
		contextId: task.contextId,
		params: { contextId: task.contextId, historyLength: 100 },
		reply: {
			result: { tasks: [ { ...task, history } ], nextPageToken: '', pageSize: 50, totalSize: 1 },
		},
		expected: {
			...conversation,
			messages: [
				{
					id: 'm1',
					role: 'user',
					content: 'Update the home page',
					author: 'Jamie',
					createdAt: timestamp,
				},
				{ id: 'm2', role: 'assistant', content: 'Updated.' },
			],
		},
	},
	{
		name: 'returns an empty list when the method is not found',
		params: { pageSize: 50 },
		reply: { error: { code: -32601, message: 'Method not found' } },
		expected: [],
	},
	{
		name: 'returns no chat when listing is unsupported',
		contextId: task.contextId,
		params: { contextId: task.contextId, historyLength: 100 },
		reply: { error: { code: -32004, message: 'Unsupported' } },
		expected: null,
	},
];
