import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { __ } from '@wordpress/i18n';
import { useEffect } from 'react';
import { clearToast, dismissToast, openStudioLogsAction, toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { useSites } from '@/data/queries/use-sites';

const CERTIFICATE_TRUST_QUERY_KEY = [ 'certificate-trust' ] as const;

// Rechecked on focus, so trusting the certificate outside Studio (Keychain
// Access on macOS) shows up when the user comes back.
export function useCertificateTrust( { enabled = true }: { enabled?: boolean } = {} ) {
	const connector = useConnector();
	return useQuery( {
		queryKey: CERTIFICATE_TRUST_QUERY_KEY,
		queryFn: () => connector.isCertificateTrusted(),
		meta: { persist: false },
		enabled,
	} );
}

// macOS can't trust the certificate for the user, so the action reveals it.
export const isMacOS = /mac/i.test( navigator.platform );

export function getCertificateTrustHelp(): string {
	return isMacOS
		? __(
				"Browsers will warn about HTTPS sites until you add WordPress Studio's certificate to Keychain Access and trust it."
		  )
		: __( "Browsers will warn about HTTPS sites until you trust WordPress Studio's certificate." );
}

export function getCertificateTrustActionLabel(): string {
	return isMacOS ? __( 'Show certificate' ) : __( 'Trust certificate' );
}

const UNTRUSTED_CERTIFICATE_TOAST_ID = 'certificate-untrusted';

// Warns while an HTTPS site runs on a certificate the OS doesn't trust, which
// also happens to a certificate that was trusted before (a migration to another
// computer keeps the certificate and drops its trust). Mount once near the app root.
export function useUntrustedCertificateWarning(): void {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const { data: sites } = useSites();
	const hasRunningHttpsSite = !! sites?.some( ( site ) => site.running && site.enableHttps );
	const { data: isTrusted } = useCertificateTrust( { enabled: hasRunningHttpsSite } );
	const isUntrusted = hasRunningHttpsSite && isTrusted === false;
	useEffect( () => {
		if ( ! isUntrusted ) {
			clearToast( UNTRUSTED_CERTIFICATE_TOAST_ID );
			return;
		}
		toast.warning( __( 'HTTPS certificate isn’t trusted' ), {
			id: UNTRUSTED_CERTIFICATE_TOAST_ID,
			description: getCertificateTrustHelp(),
			action: {
				label: getCertificateTrustActionLabel(),
				dismissOnSuccess: false,
				onClick: async () => {
					await connector.trustCertificate();
					await queryClient.invalidateQueries( { queryKey: CERTIFICATE_TRUST_QUERY_KEY } );
				},
			},
		} );
	}, [ isUntrusted, connector, queryClient ] );
}

export function useTrustCertificate() {
	const connector = useConnector();
	const queryClient = useQueryClient();
	return useMutation( {
		mutationFn: () => connector.trustCertificate(),
		onError: () =>
			toast.error( __( 'Couldn’t trust certificate' ), {
				id: 'certificate-trust-error',
				action: openStudioLogsAction( connector ),
			} ),
		onSuccess: () => dismissToast( 'certificate-trust-error' ),
		onSettled: () => queryClient.invalidateQueries( { queryKey: CERTIFICATE_TRUST_QUERY_KEY } ),
	} );
}
