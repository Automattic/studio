import styles from './chat-preview.module.css';

export function ChatPreview( { prompt }: { prompt: string } ) {
	return (
		<div className={ styles.prompt } data-side="user" data-joined-below>
			{ prompt }
		</div>
	);
}
