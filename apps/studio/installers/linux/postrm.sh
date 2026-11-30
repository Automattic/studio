#!/bin/sh
# On `purge`, remove the Studio root CA from the system trust store.

set -e

case "$1" in
	remove|purge)
		# Created by postinst rather than tracked in the package manifest.
		rm -f /usr/lib/studio/resources/bin/node-bind \
			/opt/Studio/resources/bin/node-bind \
			/opt/studio/resources/bin/node-bind
		;;
esac

case "$1" in
	purge)
		STUDIO_CA_PATH="/usr/local/share/ca-certificates/studio-ca.crt"
		if [ -f "$STUDIO_CA_PATH" ]; then
			rm -f "$STUDIO_CA_PATH"
			if command -v update-ca-certificates >/dev/null 2>&1; then
				update-ca-certificates --fresh >/dev/null || true
			fi
		fi
		;;
esac

exit 0
