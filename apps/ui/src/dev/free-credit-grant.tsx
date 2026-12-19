import '@studio/ds/theme/tokens.css';
import '@studio/ds/theme/base.css';
import '@/index.css';
import { Button } from '@studio/ds';
import { useState } from 'react';
import { FreeCreditGrantDialog } from '@/features/account';
import { renderPlayground } from './playground';

function FreeCreditGrantDemo() {
	const [ open, setOpen ] = useState( false );

	return (
		<>
			<Button onClick={ () => setOpen( true ) }>Show credit grant</Button>
			<FreeCreditGrantDialog amount={ 1_500_000 } open={ open } onOpenChange={ setOpen } />
		</>
	);
}

renderPlayground( 'Free AI credits', <FreeCreditGrantDemo /> );
