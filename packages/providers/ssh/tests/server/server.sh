#!/bin/sh
# The server of the SSH e2e tests (apps/cli/commands/tests/ssh.e2e.test.ts), on Debian, as root: sshd
# on port 2222, where `deploy` signs in with the given key, and a WordPress site in /var/www/html.
#
#   server.sh install                  installs the packages, WordPress and the user
#   server.sh start <key.pub> <kind>   seeds the site and starts sshd in the background
#
# Kinds of server:
#   bash         bash login shell
#   zsh          zsh login shell
#   gateway      rewrites commands as WP Engine's gateway does: splits them as a shell would, dropping
#                quotes and backslashes, and runs the words joined by spaces
#   no-tools     no mysql, mysqldump, tar or gzip for `deploy`, so Studio uses its PHP fallbacks
#   linked-core  WordPress in __wp__, which the site's wp-load.php links to, as on WordPress.com
set -eu

case "$1" in
install)
	apt-get -o Acquire::Retries=3 update
	DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends openssh-server \
		mariadb-server mariadb-client php-cli php-mysql php-xml php-mbstring php-curl php-zip zsh \
		curl ca-certificates gzip tar
	curl -fsSLo /usr/local/bin/wp \
		https://github.com/wp-cli/wp-cli/releases/download/v2.12.0/wp-cli-2.12.0.phar
	chmod +x /usr/local/bin/wp
	wp core download --path=/opt/wordpress --allow-root --quiet
	useradd -m -s /bin/bash deploy
	mkdir -p /run/sshd
	;;
start)
	kind=$3
	install -d -o deploy -m 700 /home/deploy/.ssh
	install -o deploy -m 600 "$2" /home/deploy/.ssh/authorized_keys

	service mariadb start
	mysql -e "CREATE DATABASE wp; CREATE USER 'wp'@'localhost' IDENTIFIED BY 'wp';
		GRANT ALL ON wp.* TO 'wp'@'localhost';"

	site=/var/www/html
	core=$site
	[ "$kind" != linked-core ] || core=$site/__wp__
	mkdir -p "$core"
	cp -R /opt/wordpress/. "$core"
	if [ "$core" != "$site" ]; then
		mv "$core/wp-content" "$site/wp-content"
		ln -s __wp__/wp-load.php "$site/wp-load.php"
	fi
	mkdir -p "$site/wp-content/uploads/prod" "$site/wp-content/plugins/prod-only"
	echo prod > "$site/wp-content/uploads/prod/kept.txt"
	echo '<?php // Plugin Name: Prod only' > "$site/wp-content/plugins/prod-only/prod-only.php"
	chown -R deploy "$site"
	printf '#!/bin/sh\nexec wp --path=%s post list --fields=post_title,post_author,guid --format=csv\n' "$core" > /usr/local/bin/acme-posts
	printf '#!/bin/sh\nexec wp --path=%s "$@"\n' "$core" > /usr/local/bin/acme-wp
	chmod +x /usr/local/bin/acme-posts /usr/local/bin/acme-wp
	su deploy -s /bin/sh -c "set -e
		printf '%s\n' \"define( 'WP_CONTENT_DIR', '$site/wp-content' );\" |
			wp --path=$core config create --config-file=$site/wp-config.php --dbname=wp --dbuser=wp \
				--dbpass=wp --dbprefix=acme_ --extra-php --quiet
		wp --path=$core core install --url=http://acme.test --title='Acme Production' \
			--admin_user=boss --admin_password=boss --admin_email=boss@acme.test --skip-email --quiet
		wp --path=$core post create --post_title='Only on production' --post_status=publish --quiet"

	case "$kind" in
	zsh) chsh -s /usr/bin/zsh deploy ;;
	gateway)
		cat > /usr/local/bin/gateway <<-'EOF'
			#!/bin/sh
			exec bash -c "$(printf '%s' "$SSH_ORIGINAL_COMMAND" | tr '\n' ' ' | xargs printf '%s ')"
		EOF
		chmod +x /usr/local/bin/gateway
		printf '\nMatch User deploy\n\tForceCommand /usr/local/bin/gateway\n' >> /etc/ssh/sshd_config
		;;
	# Out of the PATH sshd gives `deploy`, and still in root's, which the CLI may run as.
	no-tools) for tool in mysql mysqldump mariadb mariadb-dump tar gzip; do
		mv "/usr/bin/$tool" /usr/local/sbin/
	done ;;
	esac
	/usr/sbin/sshd -p 2222 -o PasswordAuthentication=no
	echo "SSH server ready: $kind"
	;;
esac
