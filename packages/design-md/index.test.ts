import { describe, expect, it } from 'vitest';
import {
	applyDesignToThemeJson,
	applyThemeToDesign,
	designDrift,
	googleFontsUrl,
	parseDesignMd,
	themeJsonFromDesign,
	typographyStyles,
} from './index';

const DESIGN_MD = `---
name: Sunny Bakery
colors:
  primary: "#e2231a"
  background: "#fffdf7"
  text: "#111111"
  accent-warm: "#f6c344"
typography:
  display:
    fontFamily: "'Fredoka', system-ui, sans-serif"
    fontSize: "clamp(3rem, 9vw, 8rem)"
    fontWeight: 800
    lineHeight: 0.95
  headline:
    fontFamily: "'Fredoka', system-ui, sans-serif"
    fontSize: "2rem"
    fontWeight: 700
    lineHeight: 1.05
    letterSpacing: "-0.02em"
  body:
    fontFamily: "Nunito, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Nunito, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 700
    textTransform: "uppercase"
rounded:
  none: 0
  pill: 999px
spacing:
  sm: 16px
  md: 32px
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "#ffffff"
    rounded: "{rounded.pill}"
    padding: "{spacing.sm} {spacing.md}"
---

# Sunny Bakery
`;

const BASE = { version: 3, styles: { spacing: { padding: { top: '0px' } } } };

const FIELD = {
	color: { background: 'var:preset|color|background', text: 'var:preset|color|text' },
	border: {
		width: '1px',
		style: 'solid',
		color: 'var:preset|color|text',
		radius: 'min(999px, 1.5rem)',
	},
	spacing: {
		padding: {
			top: 'var:preset|spacing|sm',
			right: 'var:preset|spacing|md',
			bottom: 'var:preset|spacing|sm',
			left: 'var:preset|spacing|md',
		},
	},
	typography: {
		fontFamily: 'var:preset|font-family|nunito',
		fontSize: 'var:preset|font-size|body',
		fontWeight: '400',
		lineHeight: '1.5',
	},
	':focus-visible': {
		outline: { color: 'var:preset|color|primary', style: 'solid', width: '2px', offset: '2px' },
	},
};

describe( 'parseDesignMd', () => {
	it( 'rejects a document without front matter and one that never closes it', () => {
		expect( () => parseDesignMd( '# No front matter\n' ) ).toThrow(
			/must start with YAML front matter/
		);
		expect( () => parseDesignMd( '---\nname: Open\n# prose' ) ).toThrow( /never closed/ );
	} );
} );

describe( 'themeJsonFromDesign', () => {
	it( 'maps the tokens onto theme.json and a Google Fonts URL', () => {
		const tokens = parseDesignMd( DESIGN_MD );
		const result = themeJsonFromDesign( tokens, BASE );
		expect( result ).toBeDefined();
		const { themeJson, fontsUrl, summary } = result!;

		expect( themeJson ).toEqual( {
			version: 3,
			settings: {
				color: {
					defaultPalette: false,
					palette: [
						{ slug: 'text', color: '#111111', name: 'Text' },
						{ slug: 'primary', color: '#e2231a', name: 'Primary' },
						{ slug: 'background', color: '#fffdf7', name: 'Background' },
						{ slug: 'accent-warm', color: '#f6c344', name: 'Accent Warm' },
					],
				},
				typography: {
					fontFamilies: [
						{ slug: 'fredoka', name: 'Fredoka', fontFamily: '"Fredoka", system-ui, sans-serif' },
						{ slug: 'nunito', name: 'Nunito', fontFamily: '"Nunito", sans-serif' },
					],
					defaultFontSizes: false,
					fontSizes: [
						{ slug: 'display', size: 'clamp(3rem, 9vw, 8rem)', name: 'Display' },
						{ slug: 'headline', size: '2rem', name: 'Headline' },
						{ slug: 'body', size: '1rem', name: 'Body' },
						{ slug: 'label', size: '0.75rem', name: 'Label' },
					],
				},
				spacing: {
					spacingSizes: [
						{ slug: 'sm', size: '16px', name: 'Small' },
						{ slug: 'md', size: '32px', name: 'Medium' },
					],
				},
				custom: { rounded: { none: '0px', pill: '999px' } },
			},
			styles: {
				spacing: { padding: { top: '0px' } },
				color: { background: 'var:preset|color|background', text: 'var:preset|color|text' },
				typography: {
					fontFamily: 'var:preset|font-family|nunito',
					fontSize: 'var:preset|font-size|body',
					fontWeight: '400',
					lineHeight: '1.5',
				},
				elements: {
					heading: {
						typography: {
							fontFamily: 'var:preset|font-family|fredoka',
							fontWeight: '700',
							lineHeight: '1.05',
							letterSpacing: '-0.02em',
						},
					},
					link: { color: { text: 'var:preset|color|primary' } },
					button: {
						color: { background: 'var:preset|color|primary', text: '#ffffff' },
						border: { radius: '999px' },
						spacing: {
							padding: {
								top: 'var:preset|spacing|sm',
								right: 'var:preset|spacing|md',
								bottom: 'var:preset|spacing|sm',
								left: 'var:preset|spacing|md',
							},
						},
						typography: {
							fontFamily: 'var:preset|font-family|nunito',
							fontSize: 'var:preset|font-size|label',
							fontWeight: '700',
							textTransform: 'uppercase',
						},
					},
					textInput: FIELD,
					select: FIELD,
					label: { typography: { fontFamily: 'var:preset|font-family|nunito' } },
				},
			},
		} );
		expect( fontsUrl ).toBe(
			'https://fonts.googleapis.com/css2?family=Fredoka:wght@700;800&family=Nunito:wght@400;700&display=swap'
		);
		expect( summary ).toBe( '4 colors, 2 font families, 4 text styles, 2 spacing steps' );
	} );

	it( "styles form fields with the button's radius, capped so a textarea keeps its corners", () => {
		const fieldRadius = ( rounded: string ) =>
			(
				themeJsonFromDesign(
					parseDesignMd( DESIGN_MD.replace( '"{rounded.pill}"', rounded ) ),
					BASE
				)!.themeJson.styles as { elements: { textInput: { border: { radius: string } } } }
			 ).elements.textInput.border.radius;
		expect( fieldRadius( '6px' ) ).toBe( '6px' );
		expect( fieldRadius( '"0.5rem"' ) ).toBe( '0.5rem' );
		expect( fieldRadius( '"{rounded.pill}"' ) ).toBe( 'min(999px, 1.5rem)' );
	} );

	it( 'returns undefined when the tokens have no colors', () => {
		expect(
			themeJsonFromDesign( parseDesignMd( '---\nname: Empty\n---\n# Empty\n' ), BASE )
		).toBeUndefined();
	} );
} );

describe( 'googleFontsUrl', () => {
	it( 'loads web fonts without sending system font families to Google Fonts', () => {
		const system = { fontFamily: 'system-ui, sans-serif' };
		expect( googleFontsUrl( [ system ] ) ).toBeUndefined();
		expect( googleFontsUrl( [ system, { fontFamily: 'Inter', fontWeight: 400 } ] ) ).toBe(
			'https://fonts.googleapis.com/css2?family=Inter:wght@400&display=swap'
		);
	} );

	it( 'honors the display strategy and returns undefined without families', () => {
		const styles = typographyStyles( parseDesignMd( DESIGN_MD ) ).map( ( [ , style ] ) => style );
		expect( googleFontsUrl( styles, 'block' ) ).toMatch( /&display=block$/ );
		expect( googleFontsUrl( [] ) ).toBeUndefined();
	} );
} );

describe( 'designDrift', () => {
	it( 'lists the tokens theme.json lacks or sets differently', () => {
		const tokens = parseDesignMd( DESIGN_MD );
		const themeJson = themeJsonFromDesign( tokens, BASE )!.themeJson;
		expect( designDrift( tokens, themeJson ) ).toEqual( [] );
		expect(
			designDrift( tokens, {
				settings: {
					color: {
						palette: [
							{ slug: 'base', color: '#fff' },
							{ slug: 'accent-warm', color: '#f6c344' },
						],
					},
				},
			} )
		).toEqual( [] );

		const settings = themeJson.settings as {
			color: { palette: Array< { slug: string; color: string } > };
			spacing: { spacingSizes: unknown[] };
		};
		settings.color.palette[ 1 ].color = '#E2231A';
		settings.color.palette[ 2 ].color = '#000000';
		settings.spacing.spacingSizes = [];
		expect( designDrift( tokens, themeJson ) ).toEqual( [
			{ kind: 'color', slug: 'background', design: '#fffdf7', theme: '#000000' },
			{ kind: 'spacing', slug: 'sm', design: '16px', theme: undefined },
			{ kind: 'spacing', slug: 'md', design: '32px', theme: undefined },
		] );
	} );
} );

describe( 'applying drift', () => {
	const tokens = parseDesignMd( DESIGN_MD );
	const drifted = () => {
		const themeJson = themeJsonFromDesign( tokens, BASE )!.themeJson;
		const settings = themeJson.settings as {
			color: { palette: Array< { slug: string; color: string } > };
			spacing: { spacingSizes: unknown[] };
			typography: { fontFamilies: Array< { slug: string; name: string; fontFamily: string } > };
		};
		settings.color.palette[ 2 ].color = '#000000';
		settings.color.palette.push( { slug: 'extra', color: '#123456' } );
		settings.spacing.spacingSizes = [];
		settings.typography.fontFamilies[ 1 ].fontFamily = '"Lora", serif';
		settings.typography.fontFamilies.push( {
			slug: 'playfair',
			name: 'Playfair Display',
			fontFamily: '"Playfair Display", serif',
		} );
		(
			themeJson.styles as { elements: { heading: { typography: { fontFamily: string } } } }
		 ).elements.heading.typography.fontFamily = 'var:preset|font-family|playfair';
		return themeJson;
	};

	it( 'finds a style using another font than DESIGN.md gives it', () => {
		expect( designDrift( tokens, drifted() ) ).toContainEqual( {
			kind: 'style-font',
			slug: 'heading',
			design: 'Fredoka',
			theme: 'Playfair Display',
		} );
	} );

	it( 'writes the DESIGN.md values into theme.json and keeps its other presets', () => {
		const themeJson = drifted();
		const fixed = applyDesignToThemeJson( tokens, themeJson, designDrift( tokens, themeJson ) );
		expect( designDrift( tokens, fixed ) ).toEqual( [] );
		expect( ( fixed.settings as { color: { palette: unknown[] } } ).color.palette ).toContainEqual(
			{ slug: 'extra', color: '#123456' }
		);
		expect( fixed.styles ).toEqual( themeJsonFromDesign( tokens, BASE )!.themeJson.styles );
	} );

	it( 'adds a missing text color before the others, whose classes must win over has-text-color', () => {
		const themeJson = themeJsonFromDesign( tokens, BASE )!.themeJson;
		const { color } = themeJson.settings as { color: { palette: Array< { slug: string } > } };
		color.palette = color.palette.filter( ( { slug } ) => slug !== 'text' );
		const fixed = applyDesignToThemeJson( tokens, themeJson, designDrift( tokens, themeJson ) );
		expect(
			( fixed.settings as { color: typeof color } ).color.palette.map( ( { slug } ) => slug )
		).toEqual( [ 'text', 'primary', 'background', 'accent-warm' ] );
	} );

	it( 'finds the colors the site uses in place of the DESIGN.md ones and settles them both ways', () => {
		const themeJson = themeJsonFromDesign( tokens, BASE )!.themeJson;
		const styles = themeJson.styles as {
			color: Record< string, string >;
			elements: { button: { color: Record< string, string > } };
		};
		styles.color.background = '#f0e6d2';
		styles.color.text = 'var(--wp--preset--color--text)';
		styles.elements.button.color.background = 'var:preset|color|accent-warm';
		styles.elements.button.color.text = '#FFFFFF';
		const drift = designDrift( tokens, themeJson );
		expect( drift ).toEqual( [
			{ kind: 'style-color', slug: 'background', design: '#fffdf7', theme: '#f0e6d2' },
			{ kind: 'style-color', slug: 'button-background', design: '#e2231a', theme: '#f6c344' },
		] );
		expect( designDrift( tokens, applyDesignToThemeJson( tokens, themeJson, drift ) ) ).toEqual(
			[]
		);

		const design = applyThemeToDesign( DESIGN_MD, drift );
		expect( design ).toBe(
			DESIGN_MD.replace( 'background: "#fffdf7"', 'background: "#f0e6d2"' ).replace(
				'backgroundColor: "{colors.primary}"',
				'backgroundColor: "{colors.accent-warm}"'
			)
		);
		expect( designDrift( parseDesignMd( design ), themeJson ) ).toEqual( [] );
	} );

	it( 'settles a font theme.json swapped under its old slug', () => {
		const themeJson = themeJsonFromDesign( tokens, BASE )!.themeJson;
		const fonts = (
			themeJson.settings as {
				typography: { fontFamilies: { fontFamily: string }[] };
			}
		 ).typography.fontFamilies;
		fonts[ 0 ].fontFamily = 'Georgia, serif';
		const drift = designDrift( tokens, themeJson );
		expect( drift ).toMatchObject( [ { kind: 'font-family', theme: 'Georgia' } ] );
		expect(
			designDrift( parseDesignMd( applyThemeToDesign( DESIGN_MD, drift ) ), themeJson )
		).toEqual( [] );
	} );

	it( 'compares the styles saved in the Site Editor and marks the drifts they cause', () => {
		const themeJson = themeJsonFromDesign( tokens, BASE )!.themeJson;
		const saved = {
			settings: {
				typography: {
					fontFamilies: {
						custom: [ { slug: 'lora', name: 'Lora', fontFamily: 'Lora, serif' } ],
					},
				},
			},
			styles: {
				color: { background: '#f0e6d2' },
				typography: { fontFamily: 'var:preset|font-family|lora' },
			},
		};
		expect( designDrift( tokens, themeJson, saved ) ).toEqual( [
			{ kind: 'style-font', slug: 'body', design: 'Nunito', theme: 'Lora', siteEditor: true },
			{
				kind: 'style-color',
				slug: 'background',
				design: '#fffdf7',
				theme: '#f0e6d2',
				siteEditor: true,
			},
		] );
		expect( applyThemeToDesign( DESIGN_MD, designDrift( tokens, themeJson, saved ) ) ).toContain(
			'fontFamily: "Lora, sans-serif"'
		);
	} );

	it( 'writes theme.json values back into the front matter and leaves the rest as written', () => {
		const design = applyThemeToDesign( DESIGN_MD, designDrift( tokens, drifted() ) );
		expect( design ).toBe(
			DESIGN_MD.replace( 'background: "#fffdf7"', 'background: "#000000"' )
				.replace( /'Fredoka'/g, "'Playfair Display'" )
				.replace( /Nunito, sans-serif/g, 'Lora, sans-serif' )
		);
	} );
} );
