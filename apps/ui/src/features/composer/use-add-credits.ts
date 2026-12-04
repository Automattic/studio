import { useState, type RefObject } from 'react';
import { useStudioAssistantTopUpPricing } from '@/data/queries/use-top-up-pricing';
import { useOpenAiCreditsCheckout } from '@/features/credits';

// The chooser when priced options exist, else straight to checkout for the
// single fixed top-up. `returnFocus` is where focus goes when the chooser
// closes, for an opener that is gone by then, like the model menu.
export function useAddCredits() {
	const openCheckout = useOpenAiCreditsCheckout();
	const { data: topUpPricing } = useStudioAssistantTopUpPricing();
	const [ purchase, setPurchase ] = useState< {
		returnFocus?: RefObject< HTMLElement | null >;
	} | null >( null );
	const openAddCredits = ( returnFocus?: RefObject< HTMLElement | null > ) => {
		if ( ( topUpPricing?.options.length ?? 0 ) > 0 ) {
			setPurchase( { returnFocus } );
			return;
		}
		openCheckout();
	};
	return { openAddCredits, purchase, closePurchase: () => setPurchase( null ) };
}
