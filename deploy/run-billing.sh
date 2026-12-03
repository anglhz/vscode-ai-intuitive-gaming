#!/bin/sh
# Install outside the document root; cron runs this as the site's PHP-FPM user.
set -eu
# The PHP module reads the same private configuration file as the website.
exec /usr/bin/php /home/intuitive-gaming/htdocs/vscode-ai-intuitive-gaming/services/billing/run.php "$@"
