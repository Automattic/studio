import { Button } from '@studio/ds';
import { siteIcons } from '@/data/site-environment';
import { __ } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { ChatPreview } from '../chat-preview';
import conversation from './conversation/style.module.css';
import { SessionFrame } from './session-frame';
import styles from './style.module.css';

type PreviewStartProps = {
	name?: string;
	prompt?: string;
	error: string;
	retry?: { label: string; run: () => void };
};

export function PreviewStart( { prompt, name, error, retry }: PreviewStartProps ) {
	return (
		<main className={ styles.standalone }>
			<SessionFrame
				header={
					<header className={ styles.header }>
						<siteIcons.preview />
						<span className={ styles.headerSite }>{ name || __( 'WordPress Studio' ) }</span>
					</header>
				}
			>
				<div className={ clsx( styles.column, styles.conversationSpacing, conversation.root ) }>
					{ prompt && <ChatPreview prompt={ prompt } /> }
					<div className={ conversation.speakerGroup }>
						<div role="alert" className={ conversation.marker }>
							{ error }
							{ prompt && ! retry && (
								<p>
									{ __( 'Copy your prompt and check your sites before creating another preview.' ) }
								</p>
							) }
						</div>
						<div className={ styles.previewActions }>
							{ retry && <Button onClick={ retry.run }>{ retry.label }</Button> }
							<Button
								variant="inline-link"
								size="inline"
								render={ <a href="/" /> }
								nativeButton={ false }
								role="link"
							>
								{ __( 'Open WordPress Studio' ) }
							</Button>
						</div>
					</div>
				</div>
			</SessionFrame>
		</main>
	);
}
