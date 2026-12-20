<?php
$branch = (int) floor(PHP_VERSION_ID / 100);
$minimum = [802 => 80235, 803 => 80336, 804 => 80427, 805 => 80512];
if (!isset($minimum[$branch]) || PHP_VERSION_ID < $minimum[$branch]) {
    fwrite(STDERR, "A supported security release is required: PHP 8.2.35+, 8.3.36+, 8.4.27+ or 8.5.12+.\n");
    exit(1);
}
if (filter_var(ini_get('session.upload_progress.enabled'), FILTER_VALIDATE_BOOLEAN)) {
    fwrite(STDERR, "Disable session.upload_progress.enabled in php.ini or at process startup, then restart PHP.\n");
    exit(1);
}
if (!class_exists('PDO') || !in_array('sqlite', PDO::getAvailableDrivers(), true)) {
    echo "PDO SQLite is not enabled.\n";
    exit(2);
}
echo 'PHP ' . PHP_VERSION . " / PDO SQLite ready\n";
