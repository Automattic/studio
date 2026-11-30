#!/bin/sh
# WordPress Studio — DEB postinst hook.
set -e

# Probe both layouts used by electron-installer-debian.
NODE_PATHS="/usr/lib/studio/resources/bin/node
/opt/Studio/resources/bin/node
/opt/studio/resources/bin/node"

# Upgrades must also remove capabilities granted by older packages.
for node in $NODE_PATHS; do
	if [ -f "$node" ]; then
		capabilities=$(getcap "$node")
		if [ -n "$capabilities" ]; then
			setcap -r "$node"
		fi
	fi
done

if ! getent group studio >/dev/null; then
	addgroup --system studio
fi

BIND_NODE_TMP=""
trap 'if [ -n "$BIND_NODE_TMP" ]; then rm -f "$BIND_NODE_TMP"; fi' 0

for node in $NODE_PATHS; do
	if [ ! -x "$node" ]; then
		continue
	fi

	# Only explicitly enrolled accounts may execute the capable interpreter.
	# Publish it after ownership and permissions are set, including on upgrades.
	BIND_NODE_TMP=$(mktemp "${node}-bind.XXXXXX")
	cp "$node" "$BIND_NODE_TMP"
	chown root:studio "$BIND_NODE_TMP"
	chmod 0750 "$BIND_NODE_TMP"
	setcap 'cap_net_bind_service=+ep' "$BIND_NODE_TMP"
	mv -f "$BIND_NODE_TMP" "${node}-bind"
	BIND_NODE_TMP=""
done

echo 'WordPress Studio: custom-domain ports 80/443 require membership in the studio group.' >&2
echo '                  An administrator can run: sudo adduser <username> studio' >&2
echo '                  Sign out and back in after joining the group.' >&2

exit 0
