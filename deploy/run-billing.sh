#!/bin/sh
# Install outside the document root; cron runs this as the site's PHP-FPM user.
set -eu
set -a
. /home/intuitive-gaming/.config/intuitive-gaming/billing.env
set +a
exec /usr/bin/php /home/intuitive-gaming/htdocs/vscode-ai-intuitive-gaming/services/billing/run.php "$@"
