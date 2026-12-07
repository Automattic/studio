import type { RemoteSite } from './remote-hosts';

export interface AskUserQuestion {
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

export interface SiteInfo {
	// Local site id from the registry. Optional: sites replayed from events
	// written before siteId existed only carry the path.
	id?: string;
	name: string;
	path: string;
	running: boolean;
	// A site on a host other than this computer; a local site has none.
	remote?: RemoteSite;
	url?: string;
}
