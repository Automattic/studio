<?php
/**
 * The preview bar's markup, for bar.js to show in a shadow root. In English on purpose: a preview's
 * visitors aren't using WordPress Studio, so its language isn't theirs.
 *
 * @package WP_Studio
 *
 * @var string $href Destination of the app icon.
 * @var string $remix Remix URL, empty when no copy is available.
 * @var array{url: string, new_tab: bool, counted: bool}|null $launch Where "Pick a plan & launch"
 *      leads, or null for no such button. WordPress.com's own script counts its clicks when `counted`.
 */

defined( 'ABSPATH' ) || exit;

// WordPress Studio app mark from packages/ds/primitives/studio-icon/assets/studio-light.svg.
$logo = '<svg viewBox="0 0 1024 1024" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M683.591 807.22L787.827 505.496C807.27 456.719 813.751 417.774 813.751 383.165C813.751 370.623 812.902 358.932 811.436 348.015C838.054 396.637 853.254 452.538 853.254 511.923C853.254 637.97 785.049 747.99 683.591 807.22ZM558.987 351.731C579.51 350.647 598.027 348.479 598.027 348.479C616.39 346.311 614.229 319.213 595.867 320.297C595.867 320.297 540.624 324.632 504.902 324.632C471.34 324.632 415.017 320.297 415.017 320.297C396.577 319.213 394.494 347.395 412.857 348.479C412.857 348.479 430.293 350.647 448.656 351.731L501.816 497.599L427.13 721.821L302.834 351.731C323.435 350.647 341.875 348.479 341.875 348.479C360.237 346.311 358.077 319.213 339.714 320.297C339.714 320.297 284.472 324.632 248.749 324.632C242.345 324.632 234.784 324.478 226.76 324.245C287.866 231.568 392.719 170.325 512 170.325C600.882 170.325 681.74 204.315 742.46 260.06C740.994 259.983 739.528 259.751 738.062 259.751C704.5 259.751 680.737 289.017 680.737 320.374C680.737 348.557 696.939 372.326 714.299 400.509C727.261 423.271 742.46 452.46 742.46 494.734C742.46 524.001 733.819 560.777 716.459 605.219L682.434 719.111L559.064 351.886L558.987 351.731ZM512 853.597C478.515 853.597 446.187 848.642 415.557 839.661L517.941 541.808L622.871 829.518C623.565 831.222 624.414 832.77 625.34 834.241C589.849 846.707 551.734 853.597 512 853.597ZM170.669 511.923C170.669 462.371 181.316 415.374 200.219 372.868L363.015 819.376C249.135 764.017 170.669 647.183 170.669 511.923ZM512 132C302.68 132 132.4 302.489 132.4 512C132.4 721.511 302.68 892 512 892C721.32 892 891.599 721.511 891.599 512C891.599 302.489 721.32 132 512 132Z"/></svg>';
?>
<template id="wp-studio-preview-bar" data-ajax="<?php echo esc_url( wp_make_link_relative( admin_url( 'admin-ajax.php' ) ) ); ?>">
	<style><?php readfile( __DIR__ . '/bar.css' ); ?></style>
	<div class="bar" role="region" aria-label="Preview">
		<div class="panel">
			<div class="notice">
				<?php if ( $remix ) : ?>
					<?php echo $logo; ?>
				<?php else : ?>
					<a class="icon" href="<?php echo esc_url( $href ); ?>" target="_blank" rel="noopener" aria-label="WordPress Studio" title="WordPress Studio"><?php echo $logo; ?></a>
				<?php endif; ?>
				<span>Only people with this link can see the site.<?php echo $launch ? ' Launch to make it public.' : ''; ?></span>
			</div>
			<?php if ( $remix || $launch ) : ?>
				<div class="actions">
					<?php if ( $remix ) : ?>
						<a class="build" href="<?php echo esc_url( $remix ); ?>" target="_blank" rel="noopener">Remix</a>
					<?php endif; ?>
					<?php if ( $launch ) : ?>
						<a class="launch" href="<?php echo esc_url( $launch['url'] ); ?>"<?php echo $launch['new_tab'] ? ' target="_blank" rel="noopener"' : ''; ?><?php echo $launch['counted'] ? ' data-wpcom-preview-cta="badge" data-wpcom-preview-badge="' . esc_attr( WP_Studio\Preview\BADGE ) . '"' : ''; ?>>Pick a plan &amp; launch</a>
					<?php endif; ?>
				</div>
			<?php endif; ?>
		</div>
	</div>
</template>
