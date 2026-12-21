export interface AskUserQuestion {
	recommendationId?: string;
	question: string;
	options: { label: string; description: string; image?: string }[];
	multiSelect?: boolean;
	allowFreeForm?: boolean;
	// Marks Studio's confirmation card: `question` is its heading, `options` are
	// approve then decline, and `details` name each target and consequence.
	confirmation?: { details: string[] };
}

export type AskUserHandler = (
	questions: AskUserQuestion[]
) => Promise< Record< string, string > >;

// Shows the questions and returns at once: the user's next message is the answer.
export type ShowQuestionsHandler = ( questions: AskUserQuestion[] ) => Promise< void >;

export interface SiteInfo {
	// Local site id from the registry. Optional: sites replayed from events
	// written before siteId existed only carry the path.
	id?: string;
	name: string;
	path: string;
	running: boolean;
	// A remote site the agent works on directly, as `<provider>:<id>`.
	remoteSite?: string;
	// Set by the host for this turn only, while the site is still a preview.
	unlaunchedPreview?: boolean;
	url?: string;
}
