import { RuleTester } from 'eslint';
import { describe } from 'vitest';
import rule from '../src/rules/require-button-icon-position';

const tester = new RuleTester( {
	languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
} );
const imports = "import { Button, ToolbarButton as Tool, IconButton } from '@studio/ds';";
const errors = [ { messageId: 'missingPosition' } ];

describe( 'require-button-icon-position', () => {
	tester.run( 'require-button-icon-position', rule, {
		valid: [
			'<Button><DownloadIcon />Download</Button>',
			imports + '<Button>Launch</Button>',
			imports + '<Button>Help<ExternalLinkIcon data-icon="inline-end" /></Button>',
			imports + '<Button><DownloadIcon data-icon="inline-start" />Download</Button>',
			imports + '<Tool><FullscreenIcon data-icon="inline-start" />{ open && "Chat" }</Tool>',
			imports + '<Button><span data-icon="inline-start"><AnnotateIcon /></span>Edit</Button>',
			imports + '<IconButton icon={<CloseIcon />} label="Close" />',
			imports + '<Button aria-label="Close"><CloseIcon /></Button>',
			imports + '<Button variant="unstyled"><PlusIcon />Add</Button>',
			imports + '<Button size="inline"><PlusIcon />Add</Button>',
		],
		invalid: [
			{
				code:
					imports +
					'<TooltipTrigger render={<Tool />}><FullscreenIcon />{ open && "Chat" }</TooltipTrigger>',
				output:
					imports +
					'<TooltipTrigger render={<Tool />}><FullscreenIcon data-icon="inline-start" />{ open && "Chat" }</TooltipTrigger>',
				errors,
			},
			{
				code: imports + '<Tool><FullscreenIcon inward />{ open && "Chat" }</Tool>',
				output:
					imports +
					'<Tool><FullscreenIcon data-icon="inline-start" inward />{ open && "Chat" }</Tool>',
				errors,
			},
			{
				code:
					imports +
					'<Button>\n{ /* busy */ }{ ! busy && <DownloadIcon /> }{ __( "Download" ) }</Button>',
				output:
					imports +
					'<Button>\n{ /* busy */ }{ ! busy && <DownloadIcon data-icon="inline-start" /> }{ __( "Download" ) }</Button>',
				errors,
			},
			{
				code: imports + '<Button><span><AnnotateIcon /></span>Edit</Button>',
				output:
					imports + '<Button><span data-icon="inline-start"><AnnotateIcon /></span>Edit</Button>',
				errors,
			},
			{
				code: imports + '<Button>{ busy ? <Spinner /> : <CopyIcon /> }Copy</Button>',
				output:
					imports +
					'<Button>{ busy ? <Spinner data-icon="inline-start" /> : <CopyIcon data-icon="inline-start" /> }Copy</Button>',
				errors: [ ...errors, ...errors ],
			},
		],
	} );
} );
