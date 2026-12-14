<?php
/**
 * The preview bar's markup, for bar.js to show in a shadow root. In English on purpose: a preview's
 * visitors aren't using WordPress Studio, so its language isn't theirs.
 *
 * @package WP_Studio
 *
 * @var string $href Where "Build one like this" leads.
 * @var array{url: string, new_tab: bool, counted: bool}|null $launch Where "Pick a plan & launch"
 *      leads, or null for no such button. WordPress.com's own script counts its clicks when `counted`.
 */

defined( 'ABSPATH' ) || exit;

$logo = '<svg viewBox="0 0 18 18" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M0 9C0 4.04 4.04 0 9 0C13.96 0 18 4.04 18 9C18 13.96 13.96 18 9 18C4.04 18 0 13.96 0 9ZM15.54 8.85L13.07 15.99C15.47 14.59 17.09 11.98 17.09 9C17.09 7.59 16.73 6.27 16.1 5.12C16.13 5.37 16.15 5.65 16.15 5.95C16.15 6.77 16 7.69 15.54 8.85ZM11.04 5.13C11.04 5.13 10.6 5.18 10.11 5.2L10.12 5.21L13.04 13.91L13.85 11.21C14.26 10.16 14.46 9.28 14.46 8.59C14.46 7.59 14.1 6.9 13.8 6.36C13.76 6.31 13.73 6.26 13.7 6.21C13.33 5.6 13 5.08 13 4.46C13 3.72 13.56 3.03 14.36 3.03C14.38 3.03 14.4 3.03 14.42 3.03C14.44 3.03 14.45 3.03 14.46 3.03C13.02 1.71 11.11 0.91 9 0.91C6.17 0.91 3.69 2.36 2.24 4.55C2.43 4.56 2.61 4.56 2.76 4.56C3.61 4.56 4.92 4.46 4.92 4.46C5.35 4.43 5.4 5.08 4.97 5.13C4.97 5.13 4.53 5.18 4.04 5.2L6.99 13.97L8.76 8.66L7.5 5.2C7.06 5.18 6.65 5.13 6.65 5.13C6.21 5.1 6.26 4.43 6.7 4.46C6.7 4.46 8.04 4.56 8.83 4.56C9.68 4.56 10.99 4.46 10.99 4.46C11.42 4.43 11.47 5.08 11.04 5.13ZM6.71 16.76C7.44 16.97 8.21 17.09 9 17.09C9.94 17.09 10.85 16.93 11.69 16.63C11.67 16.6 11.65 16.56 11.63 16.52L9.14 9.71L6.71 16.76ZM1.61 5.7C1.16 6.71 0.91 7.82 0.91 9C0.91 12.2 2.77 14.97 5.47 16.28L1.61 5.7Z"/></svg>';
?>
<template id="wp-studio-preview-bar" data-ajax="<?php echo esc_url( wp_make_link_relative( admin_url( 'admin-ajax.php' ) ) ); ?>">
	<style><?php readfile( __DIR__ . '/bar.css' ); ?></style>
	<div class="bar" role="region" aria-label="Preview">
		<div class="notice">
			<span class="tag">Preview</span>
			<span>Only people with this link can see the site.<?php echo $launch ? ' Launch to make it public.' : ''; ?></span>
		</div>
		<div class="actions">
			<a class="build" href="<?php echo esc_url( $href ); ?>" target="_blank" rel="noopener"><?php echo $logo; ?>Build one like this</a>
			<?php if ( $launch ) : ?>
				<a class="launch" href="<?php echo esc_url( $launch['url'] ); ?>"<?php echo $launch['new_tab'] ? ' target="_blank" rel="noopener"' : ''; ?><?php echo $launch['counted'] ? ' data-wpcom-preview-cta="badge" data-wpcom-preview-badge="' . esc_attr( WP_Studio\Preview\BADGE ) . '"' : ''; ?>>Pick a plan &amp; launch</a>
			<?php endif; ?>
		</div>
		<button type="button" class="close" aria-label="Close">×</button>
	</div>
	<button type="button" class="open" aria-label="Show the preview bar" title="WordPress Studio preview" hidden><?php echo $logo; ?></button>
</template>
