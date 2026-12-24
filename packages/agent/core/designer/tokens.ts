/**
 * A brand's design tokens and what is read from them.
 */
type PaletteEntry = {
	slug: string;
	name: string;
	hex: string;
	role: string;
	ground?: 'page' | 'section' | 'panel' | 'never' | undefined;
	ink?: string | undefined;
};

type ChromeSpec = {
	button: {
		style: string;
		fill: string | null;
		label: string;
		border: string | null;
		borderWidth: number;
		radius: number;
		paddingY: number;
		paddingX: number;
		face: string;
		weight: number;
		casing: string;
	};
	buttonOnContrast: { fill: string | null; label: string; border: string | null };
	link: { face: string; weight: number; color: string | null; underline: number; offset: number };
	rule: { weight: number; color: string | null; opacity?: number | undefined };
	navigation: { face: string; weight: number; size: number; casing: string; gap: number };
};

/** A brand's design tokens, as a direction's token pass writes them (`DESIGN_TOKENS_JSON_SHAPE`). */
export type BrandTokens = {
	color: {
		palette: PaletteEntry[];
		background: string;
		foreground: string;
		primary: string;
		primaryForeground: string;
		surface?: string | undefined;
		muted?: string | undefined;
	};
	typography: {
		fontFamilies: {
			display: { family: string; weight: number; stretch?: number | undefined };
			heading?: { family: string; weight: number } | undefined;
			body: { family: string; weight: number };
		};
		headingFrom?: number | undefined;
		fontSizes: Record< string, number > & {
			display: number;
			h1: number;
			h2: number;
			h3: number;
			body: number;
			small: number;
			nav: number;
			button: number;
		};
		scale?: number[] | undefined;
		lineHeight: { display: number; heading: number; body: number };
		letterSpacing: { display: number; heading: number; body: number };
		casing: { display: string; headings: string; nav: string; button: string };
	};
	spacing: {
		canvasWidth: number;
		unit: number;
		scale: number[];
		gutter: number;
		sectionPadding: number;
		componentGap: number;
		headingGap?: number | undefined;
		foldOffset?: number | undefined;
		grid?: { contentWidth: number; columns: number; gap: number } | undefined;
	};
	shape: {
		buttonRadius: number;
		cardRadius: number;
		inputRadius?: number | undefined;
		borderWidth: number;
		borderColor?: string | undefined;
	};
	chrome: {
		button: string;
		link: string;
		rule: string;
		navigation: string;
		panels?: string | undefined;
		groups?: string | undefined;
		heads?: string | undefined;
		spec?: ChromeSpec | undefined;
	};
	/** The idea behind the look, true of every page. */
	premise: string;
	imagery: string;
	motifs: string;
	icons?:
		| {
				style: string;
				strokeWidth: number;
				corners: string;
				sizes: { inline: number; item: number; feature: number };
				color: string;
		  }
		| undefined;
	devices?: Array< { name: string; description: string; use: string } > | undefined;
	elevation?: { shadow: string } | undefined;
	people?:
		| { likeness: 'supplied' | 'generic' | 'none'; subjects: string; rule: string }
		| undefined;
};

/** The faces a direction names, each with the weights it loads. */
export type FontManifest = {
	display: { family: string; weights: number[]; stretch?: number | undefined };
	body: { family: string; weights: number[] };
};

export type DesignGrid = {
	contentWidth: number;
	columns: number;
	gap: number;
	/** Width of one column in canvas pixels. */
	columnWidth: number;
	/** Left edge of the content area in canvas pixels. */
	left: number;
};

/**
 * The layout grid every stage shares. Tokens written before the grid existed
 * derive one from the gutter: twelve columns inside the content width with a
 * gap of three units.
 */
export function designGrid( tokens: BrandTokens ): DesignGrid {
	const { spacing } = tokens;
	const grid = spacing.grid ?? {
		contentWidth: spacing.canvasWidth - spacing.gutter * 2,
		columns: 12,
		gap: spacing.unit * 3,
	};
	const columnWidth = ( grid.contentWidth - grid.gap * ( grid.columns - 1 ) ) / grid.columns;
	return {
		...grid,
		columnWidth,
		left: Math.round( ( spacing.canvasWidth - grid.contentWidth ) / 2 ),
	};
}

export const DESIGN_TOKENS_JSON_SHAPE = `{"color":{"palette":[{"slug":"ground","name":"Ground","hex":"#hex","role":"page ground","ground":"page|section|panel|never","ink":"#hex"},{"slug":"alternate","name":"Alternate","hex":"#hex","role":"second ground","ground":"page|section|panel|never","ink":"#hex"},{"slug":"contrast","name":"Contrast","hex":"#hex","role":"contrast ground; ink on light grounds","ground":"page|section|panel|never","ink":"#hex"},{"slug":"surface","name":"Surface","hex":"#hex","role":"surface","ground":"page|section|panel|never","ink":"#hex"},{"slug":"muted","name":"Muted","hex":"#hex","role":"muted ink","ground":"page|section|panel|never","ink":"#hex"},{"slug":"primary","name":"Primary","hex":"#hex","role":"primary accent","ground":"page|section|panel|never","ink":"#hex"},{"slug":"secondary","name":"Secondary","hex":"#hex","role":"secondary accent","ground":"page|section|panel|never","ink":"#hex"}],"background":"#hex","foreground":"#hex","primary":"#hex","primaryForeground":"#hex","surface":"#hex","muted":"#hex"},"typography":{"fontFamilies":{"display":{"family":"Exact Google Font","weight":800},"heading":{"family":"The display or the body family","weight":600},"body":{"family":"Exact Google Font","weight":400}},"headingFrom":3,"scale":[12,14,16,18,20,24,30,36,48,60],"fontSizes":{"display":128,"h1":80,"h2":56,"h3":32,"h4":26,"body":22,"small":16,"nav":18,"button":20},"lineHeight":{"display":0.95,"heading":1.05,"body":1.45},"letterSpacing":{"display":-0.02,"heading":-0.01,"body":0},"casing":{"display":"sentence|lower|upper|title","headings":"sentence","nav":"title","button":"sentence"}},"spacing":{"canvasWidth":1536,"unit":8,"scale":[8,16,24,32,48,64,96,128],"gutter":96,"sectionPadding":96,"componentGap":32,"headingGap":0.9,"foldOffset":96,"grid":{"contentWidth":1344,"columns":12,"gap":24}},"shape":{"buttonRadius":6,"cardRadius":12,"inputRadius":6,"borderWidth":1,"borderColor":"#hex"},"chrome":{"button":"fill, label colour, shape, weight","link":"treatment","rule":"weight and colour, or none","navigation":"placement, size, casing","spec":{"button":{"style":"solid|outline","fill":"#hex or null","label":"#hex","border":"#hex or null","borderWidth":0,"radius":0,"paddingY":16,"paddingX":24,"face":"display|body","weight":600,"casing":"sentence|lower|upper|title"},"buttonOnContrast":{"fill":"#hex or null","label":"#hex","border":"#hex or null"},"link":{"face":"display|body","weight":600,"color":"#hex or null","underline":1,"offset":4},"rule":{"weight":1,"color":"#hex"},"navigation":{"face":"display|body","weight":600,"size":16,"casing":"title","gap":24}}},"imagery":"the photographic or illustrative language","motifs":"the graphic devices the direction establishes","icons":{"style":"line|solid|duotone","strokeWidth":1.5,"corners":"round|square","sizes":{"inline":20,"item":36,"feature":56},"color":"#hex"}}`;
